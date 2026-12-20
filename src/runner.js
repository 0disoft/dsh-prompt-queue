import { expand } from "./presets.js";

// DSH 0.3.0-rc.4. A receipt and a completed turn are independent signals.
function lastSeq(source) {
  const entries = source.getSnapshot().entries;
  for (let i = entries.length - 1; i >= 0; i--)
    if (entries[i].type === "event") return entries[i].event.seq;
  return -1;
}
function outcome(source, after, id) {
  const entries = source.getSnapshot().entries;
  const events = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const { type, event } = entries[i];
    if (type !== "event") continue;
    if (event.seq <= after) break;
    if (["turn/start", "user/message", "turn/end"].includes(event.type))
      events.push(event);
  }
  let turn,
    matched = false,
    completed = false;
  for (const { type, data } of events.reverse()) {
    // A manual turn may start before the previous receipt/idle update arrives.
    if (completed && type === "turn/start")
      return { matched, completed, followed: true };
    if (type === "turn/start") {
      if (turn !== undefined) throw Error("다른 턴이 시작되었습니다.");
      turn = data.turn;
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
  return { matched, completed };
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

function send({ session, eventSource }, text, signal, report, external, own) {
  const inbox = session.projections.faceOf("inbox");
  check(session, inbox);
  const after = lastSeq(eventSource);
  return new Promise((resolve, reject) => {
    let accepted = false,
      done = false,
      id;
    const cleanups = [];
    function finish(error) {
      if (done) return;
      done = true;
      own(null);
      for (const dispose of cleanups) dispose();
      if (error) reject(error);
      else resolve();
    }
    function observe() {
      if (done || !id) return;
      try {
        const { matched, completed, followed } = outcome(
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
        if (completed && accepted && (idle || foreign)) finish();
      } catch (error) {
        finish(error);
      }
    }
    const stop = () => finish(Error("남은 전송을 중단했습니다."));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop);
    cleanups.push(() => signal.removeEventListener("abort", stop));
    try {
      for (const store of [eventSource, session, inbox])
        cleanups.push(store.subscribe(observe));
      const submission = session.beginSubmission({
        mode: "queue",
        text,
        attachments: [],
        onRetire: (r) => {
          if (r.reason === "failed") finish(Error("요청이 거부되었습니다."));
        },
      });
      id = submission.requestId;
      if (!id) throw Error("요청 ID가 없습니다.");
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

export function createQueue(sessions) {
  const runs = new Map(),
    listeners = new Set();
  let serial = 0;
  function notify() {
    for (const fn of listeners) fn();
  }
  function stop(id) {
    runs.get(id)?.controller?.abort();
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
  async function start(id, preset, reviews = []) {
    if (runs.get(id)?.controller) return;
    const name = preset.name;
    const pending = expand(preset).map((text, index) => ({
      key: ++serial,
      text,
      review: reviews.includes(index),
    }));
    const controller = new AbortController();
    const { signal } = controller;
    let total = pending.length,
      completed = 0,
      skipped = 0,
      ref,
      binding,
      current,
      reason = "",
      status = "연결 중",
      wake,
      cancelTurn,
      notice = "",
      cancelling = false;
    const run = {};
    runs.set(id, run);
    function publish() {
      run.snapshot = {
        name,
        completed,
        total,
        skipped,
        pending: [...pending],
        current,
        reason,
        status,
        notice,
        active: !!run.controller,
        canCancel: !!cancelTurn && !cancelling,
        cancelling,
      };
      notify();
    }
    function hold(why) {
      if (signal.aborted || reason === why) return;
      if (!reason || (!cancelling && why === "외부 입력 확인")) reason = why;
      publish();
    }
    function resume() {
      if (!reason || signal.aborted || cancelling) return;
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
        if (action === "insert") {
          if (total >= 100) return false;
          pending.unshift({ key: ++serial, text: value, review: false });
          total++;
        } else pending[index] = { ...row, text: value };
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
      publish();
      if (!pending.length) wake?.();
      return true;
    }
    async function cancel() {
      if (!cancelTurn || cancelling || signal.aborted) return;
      cancelling = true;
      reason = "취소 요청 중";
      try {
        const result = cancelTurn();
        publish();
        if (!(await result).ok) throw Error();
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
      if (changed) publish();
    }
    function report(value) {
      status = value;
      publish();
    }
    Object.assign(run, { controller, hold, resume, change, cancel });
    signal.addEventListener("abort", () => wake?.(), { once: true });
    publish();
    try {
      ref = sessions.retain(id, { source: "prompt-queue" });
      binding = await Promise.race([
        ref.ready,
        new Promise((_, reject) => {
          if (signal.aborted) reject(signal.reason);
          else
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
        }),
      ]);
      if (binding.sessionId !== id) throw Error("세션 불일치");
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
          });
          wake = undefined;
          continue;
        }
        // No await or UI notification between taking this row and submitting it.
        current = pending.shift();
        status = "전송 중";
        const sent = send(
          binding,
          current.text,
          signal,
          report,
          () => hold("외부 입력 확인"),
          own,
        );
        publish();
        await sent;
        signal.throwIfAborted();
        completed++;
        if (current.review && pending.length && !cancelling)
          reason = "검토 대기";
        current = undefined;
      }
      signal.throwIfAborted();
      status = "완료";
    } catch (e) {
      status = signal.aborted
        ? cancelling
          ? "현재 턴 취소 요청 · 남은 전송 중단"
          : "중단됨 · 현재 턴은 DSH에서 관리합니다."
        : "중지 · " + e.message;
    } finally {
      ref?.release();
      // Do not retain prompt bodies or session bindings in finished runs.
      run.snapshot = {
        name,
        completed,
        total,
        skipped,
        pending: [],
        status,
        active: false,
        cancelled: total - completed - skipped,
      };
      runs.set(id, { snapshot: run.snapshot });
      notify();
    }
  }
  return {
    start,
    stop,
    pause,
    resume,
    change,
    cancel,
    get: (id) => runs.get(id)?.snapshot,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      for (const id of runs.keys()) stop(id);
      listeners.clear();
    },
  };
}
