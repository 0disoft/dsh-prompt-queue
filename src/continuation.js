import { waitForSession } from "./failures.js";
import {
  check,
  foreignPending,
  isSessionBusy,
  requireHost,
  verifiedTurn,
} from "./host.js";

// Observe only a previously opted-in execution. Do not infer completion
// from elapsed time, a disconnected driver, or an empty inbox.
export function watchContinuation(sessions, store, id, launch) {
  const controller = new AbortController();
  const { signal } = controller;
  const cleanup = [];
  function close() {
    // A host disposer must not prevent release of the retained session or
    // interrupt queue disposal for other sessions.
    let failed = false;
    while (cleanup.length) {
      try {
        cleanup.pop()();
      } catch {
        failed = true;
      }
    }
    if (failed) console.warn("Prompt Queue: resume watcher cleanup failed");
  }
  async function attach() {
    if (!store?.held || !store?.read) return;
    const record = { ...(await store.read(id)), session: id };
    const saved = record.state;
    if (
      signal.aborted ||
      saved?.autoResume !== true ||
      saved.reason ||
      (saved.current
        ? !["prepared", "accepted", "running"].includes(saved.phase)
        : saved.phase !== "ready" || !saved.anchor || !saved.pending.length) ||
      (await store.held(id)) ||
      signal.aborted
    )
      return;
    const proof = saved.current
      ? {
          requestId: saved.requestId,
          after: saved.after,
          conditional: !!saved.current.group,
        }
      : saved.anchor;
    const ref = sessions.retain(id, { source: "prompt-queue" });
    cleanup.push(() => ref.release());
    const binding = await waitForSession(ref, signal);
    if (signal.aborted || binding.sessionId !== id) return close();
    const inbox = requireHost(binding);
    let settled = false;
    const observe = () => {
      if (settled || signal.aborted) return;
      try {
        const snap = binding.session.getSnapshot();
        if (
          snap.removed ||
          snap.subagent ||
          snap.historyWasPartial ||
          snap.historyLoadStatus === "error" ||
          snap.promptError ||
          snap.lastAgentError ||
          foreignPending(snap, inbox.getSnapshot(), proof.requestId)
        ) {
          settled = true;
          close();
          return;
        }
        if (snap.openState !== "open" || isSessionBusy(binding.session, snap))
          return;
        const result = verifiedTurn(binding, proof);
        if (!result || !check(binding.session, inbox)) return;
        settled = true;
        const recovered = saved.current
          ? {
              ...record,
              result: "completed",
              verdict: result.verdict,
              none: result.none,
            }
          : { ...record, result: "ready" };
        launch(recovered, { proof, verdict: result.verdict, signal });
        close();
      } catch {
        settled = true;
        close();
      }
    };
    for (const source of [binding.session, binding.eventSource, inbox]) {
      const off = source.subscribe(observe);
      if (settled) {
        off();
        return;
      }
      cleanup.push(off);
    }
    observe();
  }
  attach().catch(close);
  return () => {
    controller.abort();
    close();
  };
}
