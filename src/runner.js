import { measureRun } from "./wire.js";
import { compilePlan } from "./presets.js";

// DSH 0.3.0-rc.4. A receipt and a completed turn are independent signals.
function lastSeq(source) {
  const entries = source.getSnapshot().entries;
  for (let i = entries.length - 1; i >= 0; i--)
    if (entries[i].type === "event") return entries[i].event.seq;
  return -1;
}
// Only the last durable assistant message in the matched turn can qualify.
function noFindings(data, turn) {
  const message = data?.message;
  if (
    !data ||
    data.turn !== turn ||
    data.interrupted ||
    message?.role !== "assistant" ||
    !Array.isArray(message.content)
  )
    return false;
  let text = "";
  for (const block of message.content) {
    if (block?.type === "reasoning") continue;
    if (block?.type !== "text" || typeof block.text !== "string") return false;
    text += block.text;
  }
  const lines = text.trimEnd().split(/\r?\n/);
  return (
    lines.pop()?.trim() === '{"pq_result":"none"}' &&
    !lines.some(
      (line) =>
        line.includes('"pq_result"') || line.trimStart().startsWith("```"),
    )
  );
}

function outcome(source, after, id) {
  const entries = source.getSnapshot().entries;
  const events = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const { type, event } = entries[i];
    if (type !== "event") continue;
    if (event.seq <= after) break;
    if (
      [
        "turn/start",
        "user/message",
        "turn/end",
        "assistant/message",
        "assistant/attempt",
        "step/start",
        "tool/result",
      ].includes(event.type)
    )
      events.push(event);
  }
  let turn,
    final,
    matched = false,
    completed = false;
  for (const { type, data } of events.reverse()) {
    // A manual turn may start before the previous receipt/idle update arrives.
    if (completed && type === "turn/start")
      return { matched, completed, followed: true };
    if (type === "turn/start") {
      if (turn !== undefined) throw Error("다른 턴이 시작되었습니다.");
      turn = data.turn;
    } else if (type === "assistant/message") {
      final = matched && !completed ? data : undefined;
    } else if (
      type === "assistant/attempt" ||
      type === "step/start" ||
      type === "tool/result"
    ) {
      final = undefined;
    } else if (type === "user/message") {
      if (
        ["runtime-context", "skill-catalog", "time-context"].includes(
          data.source?.kind,
        )
      )
        continue;
      if (turn === undefined || matched || data.source?.rpcId !== id)
        throw Error("다른 입력 또는 불완전한 기록을 감지했습니다.");
      matched = true;
    } else {
      if (data.reason?.kind !== "completed")
        throw Error("턴 종료 · " + (data.reason?.kind ?? "unknown"));
      if (!matched || turn !== data.turn)
        throw Error("턴과 요청을 확인할 수 없습니다.");
      completed = true;
    }
  }
  return { matched, completed, none: completed && noFindings(final, turn) };
}

function check(session, inbox, id, hold) {
  const s = session.getSnapshot();
  if (s.openState !== "open" || s.removed || s.subagent)
    throw Error("열려 있는 기본 세션에서 실행하세요.");
  const q = inbox.getSnapshot();
  if (
    s.pendingSubmissions.some((x) => x.requestId !== id) ||
    ["next-turn", "next-step"].some((k) =>
      q?.[k]?.some((m) => !id || m.source?.rpcId !== id),
    )
  ) {
    if (!hold) throw Error("다른 대기 메시지가 있습니다.");
    hold();
  }
  if (!id && (s.running || s.awaitingFirstTurn))
    throw Error("현재 턴이 끝난 뒤 실행하세요.");
  if (id && (s.promptError || s.lastAgentError))
    throw Error("DSH 오류를 확인하세요.");
  return (
    !s.running &&
    !s.awaitingFirstTurn &&
    !s.pendingSubmissions.length &&
    !q?.["next-turn"]?.length &&
    !q?.["next-step"]?.length
  );
}

async function send(
  { session, eventSource },
  text,
  signal,
  report,
  external,
  own,
  prepare,
  watch,
) {
  const inbox = session.projections.faceOf("inbox");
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
  const id = submission.requestId;
  try {
    if (!id) throw Error("요청 ID가 없습니다.");
    if (prepare) {
      const allowed = await prepare(id, after);
      signal.throwIfAborted();
      if (!allowed()) {
        submission.abandon();
        return false;
      }
      check(session, inbox, id);
      if (session.getSnapshot().running || lastSeq(eventSource) !== after)
        throw Error("저장 중 세션이 변경되었습니다. 기록을 확인하세요.");
    }
  } catch (e) {
    submission.abandon();
    throw e;
  }
  return new Promise((resolve, reject) => {
    let accepted = false,
      done = false;
    const cleanups = [];
    function finish(error, none) {
      if (done) return;
      done = true;
      own(null);
      for (const dispose of cleanups) dispose();
      if (error) reject(error);
      else resolve({ none });
    }
    function observe() {
      if (done || !id) return;
      try {
        const { matched, completed, followed, none } = outcome(
          eventSource,
          after,
          id,
        );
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
        if (foreign) external();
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
                  throw Error("실행 중인 턴이 변경되었습니다.");
                return session.cancel();
              }
            : null,
        );
        if (completed && accepted && (idle || foreign))
          finish(null, !foreign && none);
      } catch (error) {
        finish(error);
      }
    }
    const stop = () => finish(Error("남은 전송을 중단했습니다."));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop);
    cleanups.push(() => signal.removeEventListener("abort", stop));
    try {
      watch.current = observe;
      cleanups.push(() => {
        watch.current = null;
      });
      retire = () => finish(Error("요청이 거부되었습니다."));
      session
        .prompt([{ type: "text", text }], "queue", undefined, id)
        .then((result) => {
          if (done) return;
          if (!result.ok) return finish(Error("메시지 전송 실패"));
          accepted = true;
          report("턴 종료 대기");
          observe();
        })
        .catch(finish);
    } catch (error) {
      finish(error);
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
            reject(Error("세션 연결 시간이 초과되었습니다. 다시 확인하세요.")),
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
    if (sessionId !== id) throw Error("세션 불일치");
    const snap = session.getSnapshot();
    if (
      snap.running ||
      snap.awaitingFirstTurn ||
      snap.pendingSubmissions.length ||
      ["next-turn", "next-step"].some(
        (k) => session.projections.faceOf("inbox").getSnapshot()?.[k]?.length,
      )
    )
      return { ...record, result: "busy" };
    if (
      snap.historyWasPartial ||
      snap.openState !== "open" ||
      snap.removed ||
      snap.historyLoadStatus === "error"
    )
      return { ...record, result: "unknown" };
    try {
      const result = outcome(eventSource, state.after, state.requestId);
      if (result.matched && result.completed)
        return { ...record, result: "completed", none: result.none };
    } catch {}
    return { ...record, result: "unknown" };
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
    runs.get(id)?.hold?.("일시정지");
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
      return Promise.reject(Error("이 세션에서 이미 실행 중입니다."));
    if (
      !store ||
      !record?.state ||
      record.session !== id ||
      !["ready", "completed", "unknown"].includes(record.result)
    )
      return Promise.reject(Error("세션 또는 실행 상태를 다시 확인하세요."));
    return new Promise((resolve, reject) => {
      const done = start(id, null, [], record, decision, () =>
        resolve({ done }),
      );
      done.then((state) => {
        if (state?.status === "완료") resolve({ done });
        else reject(Error(state?.status ?? "실행을 복구할 수 없습니다."));
      }, reject);
    });
  }
  async function start(id, preset, reviews, record, decision, admitted) {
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
        ...saved.pending.map((x) => x.key),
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
          status: "시작 불가 · " + error.message,
          active: false,
        },
      });
      notify(id);
      return runs.get(id).snapshot;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let total = saved?.total ?? pending.length,
      completed = saved?.completed ?? 0,
      skipped = saved?.skipped ?? 0,
      ref,
      binding,
      current,
      reason = saved
        ? saved.reason === "검토 대기" || saved.current?.review
          ? "검토 대기"
          : "복구 확인"
        : "",
      status = "연결 중",
      wake,
      cancelTurn,
      notice = "",
      cancelling = false;
    const watch = { current: null },
      subscriptions = [];
    let prior = saved?.prior ?? null,
      autoSkipped = saved?.autoSkipped ?? 0;
    function recordResult(item, none) {
      if (!item.group || !none) {
        prior = null;
        return;
      }
      if (prior === item.group) {
        // Never cross a different task, a user edit or a review gate.
        while (
          pending.length &&
          pending[0].group === item.group &&
          !pending[0].review
        ) {
          pending.shift();
          skipped++;
          autoSkipped++;
        }
        prior = null;
      } else prior = item.group;
    }
    if (saved?.current) {
      if (decision === "skip") skipped++;
      else if (decision === "done") completed++;
      else throw Error("이전 요청을 확인하세요.");
      recordResult(
        saved.current,
        decision === "done" && record.result === "completed" && record.none,
      );
    }
    let handle,
      requestId,
      after,
      failure,
      discard = false,
      detached = false,
      phase;
    let tail = Promise.resolve();
    function snapshot() {
      return {
        version: 1,
        prior,
        phase: current ? phase : reason ? "paused" : "ready",
        runId,
        name,
        total,
        completed,
        skipped,
        autoSkipped,
        reason,
        pending: [...pending],
        current,
        requestId,
        after,
      };
    }
    function persist() {
      if (!handle || signal.aborted) return tail;
      const value = snapshot();
      tail = tail.then(() => handle.write("save", value));
      tail.catch((e) => {
        failure = e;
        controller.abort();
      });
      return tail;
    }
    const run = {};
    runs.set(id, run);
    function publish() {
      run.snapshot = {
        name,
        completed,
        total,
        skipped,
        autoSkipped,
        pending: [...pending],
        current,
        reason,
        status,
        notice,
        active: !!run.controller,
        canCancel: !!cancelTurn && !cancelling,
        cancelling,
      };
      notify(id);
    }
    function hold(why) {
      if (signal.aborted || reason === why) return;
      if (!reason || (!cancelling && why === "외부 입력 확인")) reason = why;
      persist();
      publish();
    }
    function resume() {
      if (admitted || !reason || signal.aborted || cancelling) return;
      if (current && reason !== "일시정지") return;
      if (!current && binding) {
        try {
          check(binding.session, binding.session.projections.faceOf("inbox"));
        } catch (e) {
          notice = e.message;
          publish();
          return;
        }
      }
      reason = "";
      notice = "";
      persist();
      publish();
      wake?.();
    }
    function change(key, action, value) {
      if (signal.aborted || cancelling) return false;
      const index = pending.findIndex((x) => x.key === key);
      if (action !== "insert" && index < 0) return false;
      const row = pending[index];
      if (action === "insert" || action === "edit") {
        if (typeof value !== "string" || !value.trim()) return false;
        const next = pending.slice();
        if (action === "insert") {
          if (total >= 100) return false;
          next.unshift({ key: serial + 1, text: value, review: false });
        } else
          next[index] = {
            ...row,
            group: undefined,
            text: value,
            ...(row.group ? { detached: true } : {}),
          };
        try {
          measureRun(
            name,
            current ? [current, ...next] : next,
            id,
            undefined,
            action === "insert" ? "새 지시" : "대기 " + (index + 1) + "번",
          );
        } catch (e) {
          notice = e.message;
          publish();
          return false;
        }
        notice = "";
        if (action === "insert") {
          serial++;
          total++;
        }
        pending = next;
      } else if (action === "skip") {
        pending.splice(index, 1);
        skipped++;
      } else if (action === "review") {
        pending[index] = { ...row, review: !row.review };
      } else if (action === "up" || action === "down") {
        const target = index + (action === "up" ? -1 : 1);
        if (!pending[target]) return false;
        pending.splice(index, 1);
        pending.splice(target, 0, row);
      } else return false;
      persist();
      publish();
      if (!pending.length) wake?.();
      return true;
    }
    async function cancel() {
      if (!cancelTurn || cancelling || signal.aborted) return;
      cancelling = true;
      reason = "취소 요청 중";
      try {
        if (handle) await persist();
        signal.throwIfAborted();
        const result = cancelTurn();
        publish();
        if (!(await result).ok) throw Error();
        discard = true;
        controller.abort();
      } catch {
        cancelling = false;
        reason = "일시정지";
        notice =
          "취소 요청을 확인하지 못했습니다. DSH에서 현재 턴을 확인하세요.";
        if (runs.get(id) === run) publish();
      }
    }
    function own(fn) {
      const changed = !!fn !== !!cancelTurn;
      cancelTurn = fn;
      if (fn && phase !== "running") {
        phase = "running";
        persist();
      }
      if (changed) publish();
    }
    function report(value) {
      status = value;
      if (phase === "prepared") {
        phase = "accepted";
        persist();
      }
      publish();
    }
    Object.assign(run, {
      controller,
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
      if (binding.sessionId !== id) throw Error("세션 불일치");
      signal.throwIfAborted();
      if (record)
        check(binding.session, binding.session.projections.faceOf("inbox"));
      if (store) {
        handle = await store.acquire(
          id,
          record,
          record ? "recover" : "start",
          snapshot(),
        );
        await persist();
        signal.throwIfAborted();
      }
      if (record)
        check(binding.session, binding.session.projections.faceOf("inbox"));
      for (const source of [
        binding.session,
        binding.eventSource,
        binding.session.projections.faceOf("inbox"),
      ]) {
        subscriptions.push(source.subscribe(() => watch.current?.()));
      }
      while (pending.length) {
        signal.throwIfAborted();
        if (!reason && completed) {
          try {
            check(binding.session, binding.session.projections.faceOf("inbox"));
          } catch (e) {
            reason = "외부 입력 확인";
            notice = e.message;
          }
        }
        if (reason) {
          status = "다음 전송 보류";
          await new Promise((resolve) => {
            wake = resolve;
            publish();
            admitted?.();
            admitted = undefined;
          });
          wake = undefined;
          continue;
        }
        // Reserve the step before crossing the storage boundary.
        current = pending.shift();
        status = "전송 중";
        const sent = send(
          binding,
          current.text,
          signal,
          report,
          () => hold("외부 입력 확인"),
          own,
          store
            ? async (rpc, cursor) => {
                requestId = rpc;
                after = cursor;
                phase = "prepared";
                await persist();
                return () => !reason;
              }
            : null,
          watch,
        );
        publish();
        const submitted = await sent;
        signal.throwIfAborted();
        if (submitted === false) {
          pending.unshift(current);
          current = undefined;
          requestId = undefined;
          after = undefined;
          await persist();
          continue;
        }
        completed++;
        recordResult(current, submitted.none);
        if (current.review && pending.length && !cancelling)
          reason = "검토 대기";
        current = undefined;
        requestId = undefined;
        after = undefined;
        if (store) await persist();
      }
      signal.throwIfAborted();
      status = "완료";
      discard = true;
    } catch (e) {
      status = signal.aborted
        ? cancelling
          ? "현재 턴 취소 요청 · 남은 전송 중단"
          : "중단됨 · 현재 턴은 DSH에서 관리합니다."
        : "중지 · " + e.message;
    } finally {
      run.change = run.hold = run.resume = run.cancel = undefined;
      for (const unsubscribe of subscriptions) unsubscribe();
      ref?.release();
      if (handle) {
        try {
          await tail;
          if (discard && !detached) await handle.write("clear");
        } catch (e) {
          failure = e;
        } finally {
          handle.release();
        }
      }
      if (failure) status = "저장 실패 · " + failure.message;
      else if (handle && !discard)
        status += " · PQ를 다시 열어 기록을 확인하세요.";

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
        cancelled: total - completed - skipped,
      };
      runs.set(id, { snapshot: run.snapshot });
      notify(id);
    }
    return run.snapshot;
  }
  return {
    start,
    stop,
    pause,
    resume,
    change,
    cancel,
    inspect: (id) => inspect(sessions, store, id),
    admitRecovery,
    recover: (id, record, decision) => start(id, null, [], record, decision),
    discard: (id, record) => {
      if (record.session !== id) throw Error("세션 불일치");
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
