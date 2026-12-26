import { t } from "./i18n.js";
import { asError, cleanupReport, waitForCancellation } from "./failures.js";
import { initialState, transition, checkpoint, freeTurns } from "./state.js";
import { canTransfer, HOLD, measureRun } from "./wire.js";
import { compilePlan } from "./presets.js";

import {
  check,
  isSessionBusy,
  lastSeq,
  outcome,
  OutcomeError,
  requireHost,
  requestId,
} from "./host.js";

async function send(
  binding,
  text,
  signal,
  report,
  external,
  own,
  prepare,
  watch,
  conditional,
) {
  const { session, eventSource } = binding;
  const inbox = requireHost(binding);
  check(session, inbox);
  const after = lastSeq(eventSource);
  let retire;
  const submission = session.beginSubmission({
    mode: "queue",
    text,
    attachments: [],
    onRetire: (r) => {
      if (r.reason === "failed") retire?.();
    },
  });
  let id;
  try {
    id = requestId(submission);
    if (prepare) {
      const allowed = await prepare(id, after);
      signal.throwIfAborted();
      if (!allowed()) {
        submission.abandon();
        return { blocked: "cancelled" };
      }
      const currentInbox = requireHost(binding);
      let foreign = false;
      check(session, currentInbox, id, () => {
        foreign = true;
      });
      const blocked = foreign
        ? "pending"
        : session.getSnapshot().running
          ? "busy"
          : lastSeq(eventSource) !== after
            ? "cursor"
            : null;
      if (blocked) {
        // No prompt RPC has been made. Return this reservation to the queue.
        submission.abandon();
        return { blocked };
      }
    }
  } catch (e) {
    if (typeof submission?.abandon === "function") submission.abandon();
    throw e;
  }
  return new Promise((resolve, reject) => {
    let accepted = false,
      done = false;
    const cleanups = [];
    function settle() {
      if (done) return false;
      done = true;
      own(null);
      for (const dispose of cleanups) dispose();
      return true;
    }
    /** @param {unknown} reason */
    function fail(reason) {
      if (settle()) reject(asError(reason, t("메시지 전송 실패")));
    }
    function observe() {
      if (done || !id) return;
      try {
        const { matched, completed, followed, none, verdict, hasFinal } =
          outcome(eventSource, after, id);
        let foreign = !!followed;
        const idle = check(
          session,
          inbox,
          id,
          matched
            ? () => {
                foreign = true;
              }
            : null,
        );
        if (foreign) external(followed ? "followed" : "pending");
        own(
          !foreign && matched && !completed && session.getSnapshot().running
            ? () => {
                const now = outcome(eventSource, after, id);
                check(session, inbox, id);
                if (
                  !now.matched ||
                  now.completed ||
                  !session.getSnapshot().running
                )
                  throw Error(t("실행 중인 턴이 변경되었습니다."));
                return session.cancel();
              }
            : null,
        );
        if (completed && accepted && (idle || foreign)) {
          if (conditional && !foreign && !hasFinal)
            fail(Error(t("DSH 최종 메시지 계약을 확인할 수 없습니다.")));
          else if (settle()) resolve({ none: !foreign && none, verdict });
        }
      } catch (error) {
        fail(error);
      }
    }
    const stop = () => fail(Error(t("남은 전송을 중단했습니다.")));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop);
    cleanups.push(() => signal.removeEventListener("abort", stop));
    try {
      watch.current = observe;
      cleanups.push(() => {
        watch.current = null;
      });
      retire = () => fail(Error(t("요청이 거부되었습니다.")));
      session
        .prompt([{ type: "text", text }], "queue", undefined, id)
        .then((result) => {
          if (done) return;
          if (result?.ok !== true) return fail(Error(t("메시지 전송 실패")));
          accepted = true;
          report(t("턴 종료 대기"));
          observe();
        })
        .catch(fail);
    } catch (error) {
      fail(error);
    }
  });
}

async function waitForSession(ref, signal) {
  let timer, abort;
  try {
    return await Promise.race([
      ref.ready,
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(t("세션 연결 시간이 초과되었습니다. 다시 확인하세요.")),
            ),
          15000,
        );
        abort = () => reject(signal.reason);
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
export async function inspect(sessions, store, id) {
  const record = { ...(await store.read(id)), session: id };
  const state = record.state;
  if (!state) return null;
  if (await store.held?.(id)) return { ...record, result: "owned" };
  if (!state.current) return { ...record, result: "ready" };
  const ref = sessions.retain(id, { source: "prompt-queue" });
  try {
    const { session, eventSource, sessionId } = await waitForSession(ref);
    if (sessionId !== id) throw Error(t("세션 불일치"));
    const snap = session.getSnapshot();
    if (isSessionBusy(session, snap)) return { ...record, result: "busy" };
    const unknown = (evidence) => ({ ...record, result: "unknown", evidence });
    if (snap.historyLoadStatus === "error") return unknown("load");
    if (snap.historyWasPartial) return unknown("partial");
    if (snap.openState !== "open" || snap.removed) return unknown("closed");
    try {
      const result = outcome(eventSource, state.after, state.requestId);
      if (
        result.matched &&
        result.completed &&
        (!state.current.group || result.hasFinal)
      )
        return {
          ...record,
          result: "completed",
          none: result.none,
          verdict: result.verdict,
        };
      if (!result.matched) return unknown("unmatched");
      if (!result.completed) return unknown("unfinished");
      return unknown("missingFinal");
    } catch (error) {
      return unknown(
        error instanceof OutcomeError ? error.evidence : "unavailable",
      );
    }
  } finally {
    ref.release();
  }
}

export function createQueue(sessions, store) {
  const runs = new Map(),
    listeners = new Map();
  let serial = 0;
  function notify(id) {
    for (const fn of listeners.get(id) ?? []) fn();
  }
  function stop(id) {
    runs.get(id)?.stop?.();
  }
  function pause(id) {
    runs.get(id)?.hold?.(HOLD.manual);
  }
  function resume(id) {
    runs.get(id)?.resume?.();
  }
  function change(id, key, action, value) {
    return runs.get(id)?.change?.(key, action, value) ?? false;
  }
  function cancel(id) {
    return runs.get(id)?.cancel?.();
  }
  // Resolve admission separately from the long-lived run. A failed admission
  // is reported after ownership and session references have been released.
  function admitRecovery(id, record, decision) {
    if (runs.get(id)?.controller)
      return Promise.reject(Error(t("이 세션에서 이미 실행 중입니다.")));
    if (
      !store ||
      !record?.state ||
      record.session !== id ||
      !["ready", "completed", "unknown"].includes(record.result)
    )
      return Promise.reject(Error(t("세션 또는 실행 상태를 다시 확인하세요.")));
    return new Promise((resolve, reject) => {
      const done = start(id, null, [], {
        record,
        decision,
        admitted: () => resolve({ done }),
      });
      done.then((state) => {
        if (state?.status === "완료") resolve({ done });
        else reject(Error(state?.status ?? t("실행을 복구할 수 없습니다.")));
      }, reject);
    });
  }
  async function start(
    id,
    preset,
    reviews,
    { record, decision, admitted, onAccepted } = {},
  ) {
    if (runs.get(id)?.controller) return;
    if (
      record &&
      (record.session !== id || ["owned", "busy"].includes(record.result))
    )
      return;
    const saved = record?.state;
    const name = saved?.name ?? preset.name;
    const runId = saved?.runId ?? crypto.randomUUID();
    if (saved)
      serial = Math.max(
        serial,
        ...saved.pending.map((x) => Math.max(x.key, x.batch ?? 0)),
        saved.current?.batch ?? 0,
        saved.current?.key ?? 0,
      );
    let pending;
    try {
      if (saved) {
        pending = [...saved.pending];
        if (pending.length) measureRun(name, pending, id);
      } else {
        const plan = compilePlan(preset, { session: id, reviews });
        pending = plan.items.map((item) => ({ ...item, key: ++serial }));
      }
    } catch (error) {
      runs.set(id, {
        snapshot: {
          name,
          completed: 0,
          total: 0,
          skipped: 0,
          pending: [],
          status: t("시작 불가 · ") + error.message,
          active: false,
        },
      });
      notify(id);
      return runs.get(id).snapshot;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let state = initialState({ name, runId, pending, record, decision });
    const watch = { current: null },
      subscriptions = [];
    let handle,
      ref,
      binding,
      cancelTurn,
      cancelSucceeded = false,
      cancelNotice = "",
      failure,
      notice = "",
      discard = false,
      detached = false,
      transferred = 0;
    /** @type {(() => void) | undefined} */
    let wake;
    let terminalCause;
    function dispatch(type, data) {
      const next = transition(state, { type, ...data });
      if (state === next) return false;
      state = next;
      return true;
    }
    let tail = Promise.resolve();
    function persist(verdict) {
      if (!handle || signal.aborted) return tail;
      const value = checkpoint(state);
      tail = tail.then(() => handle.write("save", value, verdict));
      tail.catch((e) => {
        failure = asError(e, t("실행 기록 저장 요청 실패"));
        controller.abort();
      });
      return tail;
    }
    const run = {};
    runs.set(id, run);
    function publish() {
      const {
        completed,
        total,
        skipped,
        autoSkipped,
        pending,
        current,
        reason,
        status,
        cancelling,
      } = state;
      run.snapshot = {
        name,
        completed,
        total,
        skipped,
        autoSkipped,
        waitingReview: state.waitingReview,
        pending: [...pending],
        current,
        reason,
        cause: state.cause,
        status,
        notice,
        active: true,
        free: freeTurns(state),
        canAppend:
          !signal.aborted &&
          !cancelling &&
          !!(current || pending.length) &&
          (!store || !!handle),
        canCancel: !!cancelTurn && !cancelling,
        cancelling,
      };
      notify(id);
    }
    function hold(reason, cause) {
      if (signal.aborted || !dispatch("hold", { reason, cause })) return;
      persist();
      publish();
    }
    function resume() {
      if (admitted || signal.aborted) return;
      const next = transition(state, { type: "resume" });
      if (next === state) return;
      if (!state.current && binding) {
        try {
          check(binding.session, requireHost(binding));
        } catch (e) {
          notice = e.message;
          publish();
          return;
        }
      }
      state = next;
      cancelNotice = "";
      notice = "";
      persist();
      publish();
      wake?.();
    }
    function append(preset) {
      if (
        signal.aborted ||
        state.terminal ||
        state.cancelling ||
        (!state.current && !state.pending.length) ||
        (store && !handle)
      )
        return false;
      try {
        const plan = compilePlan(preset, { session: id });
        const slots = freeTurns(state);
        if (plan.items.length > slots)
          throw Error(
            t(
              "남은 자리 {}턴 · 필요한 자리 {}턴. 일부만 추가하지 않습니다.",
              slots,
              plan.items.length,
            ),
          );
        // Group numbers start at one for each compiled plan. Allocate new
        // numbers beyond all live groups, including a recovered prior result.
        let group = Math.max(
          state.prior ?? 0,
          state.current?.group ?? 0,
          ...state.pending.map((x) => x.group ?? 0),
        );
        const groups = new Map();
        const batch = serial + 1;
        const items = plan.items.map((item, i) => {
          if (item.group && !groups.has(item.group))
            groups.set(item.group, ++group);
          return {
            ...item,
            key: batch + i,
            batch,
            batchName: plan.name,
            ...(item.group ? { group: groups.get(item.group) } : {}),
          };
        });
        const next = transition(state, { type: "append", items });
        if (next === state) return false;
        measureRun(
          name,
          next.current ? [next.current, ...next.pending] : next.pending,
          id,
          undefined,
          plan.name,
          next.waitingReview,
        );
        serial += items.length;
        state = next;
      } catch (e) {
        notice = e.message;
        publish();
        return false;
      }
      notice = "";
      persist();
      publish();
      return true;
    }
    function change(key, action, value) {
      if (signal.aborted) return false;
      const next = transition(state, {
        type: "change",
        action,
        key,
        value,
        nextKey: serial + 1,
      });
      if (next === state) return false;
      if (action === "edit" || action === "insert") {
        try {
          const index = next.pending.findIndex((x) => x.key === key);
          measureRun(
            name,
            next.current ? [next.current, ...next.pending] : next.pending,
            id,
            undefined,
            action === "insert"
              ? t("새 지시")
              : t("대기 ") + (index + 1) + t("번"),
            next.waitingReview,
          );
        } catch (e) {
          notice = e.message;
          publish();
          return false;
        }
        if (action === "insert") serial++;
        notice = "";
      }
      state = next;
      persist();
      publish();
      if (!state.pending.length) wake?.();
      return true;
    }
    async function cancel() {
      if (!cancelTurn || state.cancelling || signal.aborted) return;
      cancelNotice = "";
      dispatch("cancel");
      try {
        if (handle) await persist();
        signal.throwIfAborted();
        const result = cancelTurn();
        publish();
        if ((await waitForCancellation(result, signal)).ok !== true)
          throw Error();
        // The final turn can complete normally before the cancel reply.
        if (signal.aborted || state.terminal) return;
        cancelSucceeded = true;
        discard = true;
        controller.abort();
      } catch (error) {
        if (signal.aborted || state.terminal) return;
        dispatch("cancelFailed");
        cancelNotice =
          error instanceof DOMException && error.name === "TimeoutError"
            ? t("취소 응답 시간 초과 · DSH에서 현재 턴을 확인하세요.")
            : t(
                "취소 요청을 확인하지 못했습니다. DSH에서 현재 턴을 확인하세요.",
              );
        notice = cancelNotice;
        persist();
        wake?.();
        if (runs.get(id) === run) publish();
      }
    }
    function own(fn) {
      const changed = !!fn !== !!cancelTurn;
      cancelTurn = fn;
      if (fn && dispatch("running")) persist();
      if (changed) publish();
    }
    function report(status) {
      if (onAccepted) {
        const notifyAccepted = onAccepted;
        onAccepted = undefined;
        Promise.resolve()
          .then(notifyAccepted)
          .catch(() => {});
      }
      const phase = state.phase;
      dispatch("accepted", { status });
      if (phase !== state.phase) persist();
      publish();
    }
    Object.assign(run, {
      controller,
      transfer() {
        if (!wake || signal.aborted || !handle?.transfer || !canTransfer(state))
          throw Error(t("세션 또는 실행 상태를 다시 확인하세요."));
        check(binding.session, requireHost(binding));
        const count = state.pending.length;
        // Stop all local mutations before awaiting the last checkpoint. Keep
        // the session lock until DSH has answered, even when the UI closes.
        detached = true;
        tail = tail.then(async () => {
          const result = await handle.transfer(count);
          if (result.added !== count) throw Error(t("저장 응답 불일치"));
          transferred = count;
        });
        controller.abort();
        tail.catch(() => {});
        return tail;
      },
      append,
      hold,
      resume,
      change,
      cancel,
      stop() {
        discard = true;
        controller.abort();
      },
      detach() {
        detached = true;
        controller.abort();
      },
    });
    signal.addEventListener("abort", () => wake?.(), { once: true });
    publish();
    try {
      ref = sessions.retain(id, { source: "prompt-queue" });
      binding = await waitForSession(ref, signal);
      if (typeof ref.release !== "function")
        throw Error(t("DSH 세션·이벤트·취소 계약을 확인할 수 없습니다."));
      const inbox = requireHost(binding);
      if (binding.sessionId !== id) throw Error(t("세션 불일치"));
      signal.throwIfAborted();
      if (record) check(binding.session, inbox);
      if (store) {
        const initial = state;
        handle = await store.acquire(
          id,
          record,
          record ? "recover" : "start",
          checkpoint(initial),
        );
        if (
          typeof handle?.write !== "function" ||
          typeof handle.release !== "function"
        )
          throw Error(t("Web Locks가 없어 실행 소유권을 확인할 수 없습니다."));
        // Start stores the supplied checkpoint. A recovery only changes ownership.
        if (record || state !== initial)
          await persist(
            record?.result === "unknown" ? "confirmed" : record?.verdict,
          );
        signal.throwIfAborted();
      }
      if (record) check(binding.session, requireHost(binding));
      for (const source of [binding.session, binding.eventSource, inbox]) {
        const unsubscribe = source.subscribe(() => watch.current?.());
        if (typeof unsubscribe !== "function")
          throw Error(t("DSH 구독 해제 계약을 확인할 수 없습니다."));
        subscriptions.push(unsubscribe);
      }
      while (state.pending.length) {
        signal.throwIfAborted();
        if (!state.reason && state.completed) {
          try {
            check(binding.session, requireHost(binding));
          } catch (e) {
            dispatch("hold", {
              reason: HOLD.external,
              cause: e instanceof OutcomeError ? e.evidence : "host",
            });
            await persist();
            // Stop, detach or a final skip can happen before wake is installed.
            if (signal.aborted || !state.pending.length) break;
            notice = e.message;
          }
        }
        if (state.reason) {
          dispatch("wait");
          await new Promise((resolve) => {
            wake = () => resolve(undefined);
            publish();
            admitted?.();
            admitted = undefined;
          });
          wake = undefined;
          continue;
        }
        // Reserve the step before crossing the storage boundary.
        dispatch("reserve");
        const sent = send(
          binding,
          state.current.text,
          signal,
          report,
          (cause) => hold(HOLD.external, cause),
          own,
          store
            ? async (rpc, cursor) => {
                dispatch("prepare", { requestId: rpc, after: cursor });
                await persist();
                return () => !state.reason;
              }
            : null,
          watch,
          !!state.current.group,
        );
        publish();
        const submitted = await sent;
        signal.throwIfAborted();
        if (submitted.blocked) {
          dispatch("return");
          if (!state.reason)
            dispatch("hold", {
              reason: HOLD.external,
              cause: submitted.blocked,
            });
        } else dispatch("completed", { none: submitted.none });
        if (store) await persist(submitted?.verdict);
      }
      signal.throwIfAborted();
      dispatch("end", { status: "완료" });
      discard = true;
    } catch (e) {
      if (!signal.aborted)
        terminalCause = e instanceof OutcomeError ? e.evidence : "host";
      // DSH can publish the terminal event before the cancel RPC settles.
      // Wait for success (abort) or rejection, but allow stop/detach to exit.
      if (state.cancelling && !signal.aborted) {
        await new Promise((resolve) => {
          wake = () => resolve(undefined);
        });
        wake = undefined;
      }
      dispatch("end", {
        status: signal.aborted
          ? cancelSucceeded
            ? t("현재 턴 취소 요청 · 남은 전송 중단")
            : t("중단됨 · 현재 턴은 DSH에서 관리합니다.")
          : t("중지 · ") + asError(e, t("DSH 요청 실패")).message,
      });
    } finally {
      run.append = run.change = run.hold = run.resume = run.cancel = undefined;
      const cleanup = cleanupReport();
      let summaryWarning = "";
      for (const unsubscribe of subscriptions)
        cleanup.attempt(t("구독 해제"), unsubscribe);
      const sessionRef = ref;
      if (sessionRef)
        cleanup.attempt(t("세션 반환"), () => sessionRef.release());
      if (handle) {
        try {
          await tail;
          if (!detached) {
            if (discard)
              await handle.write(
                "clear",
                undefined,
                cancelSucceeded
                  ? "cancel"
                  : signal.aborted
                    ? "stop"
                    : undefined,
              );
            else if (handle.failed) {
              // The optional summary has its own request after the last checkpoint.
              // An uncertain acknowledgement must not replace the original error.
              try {
                await handle.failed();
              } catch (error) {
                summaryWarning =
                  t(" · 실패 요약 저장 확인 불가 · ") +
                  asError(error, t("응답 없음")).message;
              }
            }
          }
        } catch (e) {
          failure = asError(e, t("실행 기록 저장 요청 실패"));
        } finally {
          const lock = handle;
          cleanup.attempt(t("잠금 해제"), () => lock.release());
        }
      }
      const { completed, total, skipped, autoSkipped } = state;
      let { status } = state;
      if (transferred)
        status = t("기본 큐에 {}턴을 등록했습니다.", transferred);
      else if (failure) status = t("저장 실패 · ") + failure.message;
      else if (handle && !discard)
        status += summaryWarning + t(" · PQ를 다시 열어 기록을 확인하세요.");

      // Do not retain prompt bodies or session bindings in finished runs.
      run.snapshot = {
        name,
        completed,
        total,
        skipped,
        autoSkipped,
        pending: [],
        status,
        active: false,
        ...(transferred ? { transferred } : {}),
        ...((failure || terminalCause) && {
          cause: failure ? "storage" : terminalCause,
        }),
        cancelled: total - completed - skipped - transferred,
        notice: [cancelNotice, cleanup.notice].filter(Boolean).join(" · "),
      };
      runs.set(id, { snapshot: run.snapshot });
      notify(id);
    }
    return run.snapshot;
  }
  return {
    start: (id, preset, reviews, onAccepted) =>
      start(id, preset, reviews, { onAccepted }),
    append: (id, preset) => runs.get(id)?.append?.(preset) ?? false,
    stop,
    pause,
    resume,
    change,
    cancel,
    transfer(id) {
      const run = runs.get(id);
      if (!run?.transfer)
        throw Error(t("세션 또는 실행 상태를 다시 확인하세요."));
      return run.transfer();
    },
    inspect: (id) => inspect(sessions, store, id),
    admitRecovery,
    recover: (id, record, decision) =>
      start(id, null, [], { record, decision }),
    discard: (id, record) => {
      if (record.session !== id) throw Error(t("세션 불일치"));
      return store.discard(id, record);
    },
    get: (id) => runs.get(id)?.snapshot,
    subscribe(id, fn) {
      if (!listeners.has(id)) listeners.set(id, new Set());
      const set = listeners.get(id);
      set.add(fn);
      return () => {
        set.delete(fn);
        if (!set.size) listeners.delete(id);
      };
    },
    dispose() {
      for (const run of runs.values()) run.detach?.();
      listeners.clear();
    },
  };
}
