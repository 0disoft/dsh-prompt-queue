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
  return completed;
}

function check(session, inbox, id) {
  const s = session.getSnapshot();
  if (s.openState !== "open" || s.removed || s.subagent)
    throw Error("열려 있는 기본 세션에서 실행하세요.");
  const q = inbox.getSnapshot();
  if (
    s.pendingSubmissions.some((x) => x.requestId !== id) ||
    ["next-turn", "next-step"].some((k) =>
      q?.[k]?.some((m) => !id || m.source?.rpcId !== id),
    )
  )
    throw Error("다른 대기 메시지가 있습니다.");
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

function send({ session, eventSource }, text, signal, report) {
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
      for (const dispose of cleanups) dispose();
      if (error) reject(error);
      else resolve();
    }
    function observe() {
      if (done || !id) return;
      try {
        const idle = check(session, inbox, id);
        const completed = outcome(eventSource, after, id);
        if (completed && accepted && idle) finish();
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
  const runs = new Map();
  const listeners = new Set();
  const notify = () => listeners.forEach((fn) => fn());
  function stop(id) {
    runs.get(id)?.controller?.abort();
  }
  async function start(id, preset) {
    if (runs.get(id)?.controller) return;
    const items = expand(preset);
    const controller = new AbortController();
    const { signal } = controller;
    let completed = 0,
      ref;
    function publish(status, active = true) {
      runs.set(id, {
        name: preset.name,
        completed,
        total: items.length,
        status,
        controller: active ? controller : null,
      });
      notify();
    }
    publish("연결 중");
    try {
      ref = sessions.retain(id, { source: "prompt-queue" });
      const binding = await Promise.race([
        ref.ready,
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(Error("중단됨")), {
            once: true,
          }),
        ),
      ]);
      if (binding.sessionId !== id) throw Error("세션 불일치");
      for (const text of items) {
        signal.throwIfAborted();
        publish("전송 중");
        await send(binding, text, signal, publish);
        completed++;
      }
      publish("완료", false);
    } catch (e) {
      publish(
        signal.aborted
          ? "중단됨 · 현재 턴은 DSH에서 관리합니다."
          : "중지 · " + e.message,
        false,
      );
    } finally {
      ref?.release();
    }
  }
  return {
    start,
    stop,
    get: (id) => runs.get(id),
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
