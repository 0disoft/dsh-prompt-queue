import { randomUUID } from "node:crypto";
import { MAX_TURNS } from "./wire.js";

// Only this adapter depends on DSH's inbox, event history and driver ABI.
export function nativeHost(scope, session) {
  const agent = scope.agents?.get(session);
  const inbox = agent?.inbox;
  function live() {
    return (
      agent &&
      agent.id === session &&
      agent.session &&
      scope.agents.get(session) === agent &&
      scope.sessions?.get(session) === agent.session &&
      !(agent.options?.subagentDepth > 0) &&
      !agent.lifetimeSignal?.aborted &&
      ["idle", "running"].includes(agent.status) &&
      Array.isArray(inbox?.nextTurn) &&
      typeof inbox.splice === "function" &&
      (typeof agent.wake === "function" ||
        typeof agent.wakeDriver === "function")
    );
  }
  function capacity(n) {
    if (!live()) return { error: 503 };
    const available = Math.max(0, MAX_TURNS - inbox.nextTurn.length);
    return n > available ? { error: 409, available } : null;
  }
  function evidence(ids) {
    if (!live()) return "unknown";
    const missing = new Set(ids);
    for (const m of inbox.nextTurn) missing.delete(m.source?.rpcId);
    if (!missing.size) return "queued";
    const stillQueued = missing.size < ids.length;
    if (typeof agent.session.snapshotEvents !== "function") return "unknown";
    try {
      for (const event of agent.session.snapshotEvents(0)) {
        if (event.type === "agent/inbox/spliced") {
          for (const m of event.data.inserted ?? [])
            missing.delete(m.source?.rpcId);
        } else if (event.type === "user/message")
          missing.delete(event.data.source?.rpcId);
        if (!missing.size) return stillQueued ? "queued" : "accepted";
      }
    } catch {}
    return "unknown";
  }
  let afterAbort;
  return {
    capacity,
    evidence,
    insert(texts, ids) {
      const messages = texts.map((text, i) =>
        Object.freeze({
          role: "user",
          id: randomUUID(),
          source: Object.freeze({ kind: "user", rpcId: ids[i] }),
          content: Object.freeze([Object.freeze({ type: "text", text })]),
        }),
      );
      const rejection = capacity(messages.length);
      if (rejection) return rejection;
      afterAbort = !!agent.phase?.abort?.signal.aborted;
      inbox.splice("next-turn", Infinity, 0, messages);
      return null;
    },
    wake(ids, retry = false) {
      if (!live()) return false;
      if (retry) {
        if (agent.status === "running") return true;
        if (!ids.includes(inbox.nextTurn[0]?.source?.rpcId)) return false;
      }
      if (typeof agent.wake === "function") agent.wake();
      else agent.wakeDriver(afterAbort ?? !!agent.phase?.abort?.signal.aborted);
      return true;
    },
  };
}
