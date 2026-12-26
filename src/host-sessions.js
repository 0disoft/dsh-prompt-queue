import { randomUUID } from "node:crypto";
import { lastSeq, outcome, foreignPending } from "./host.js";

// Only the host holds a live DSH agent. The runner sees the same contract
// for event proof, inbox checks and cancellation as the interactive driver.
export function hostSessions(scope, beforeNext, join = undefined) {
  return {
    beforeNext,
    retain(id) {
      const agent = scope.agents?.get(id);
      const source = agent?.session;
      const live = () =>
        !!source &&
        agent.id === id &&
        scope.agents.get(id) === agent &&
        scope.sessions?.get(id) === source &&
        !agent.lifetimeSignal?.aborted &&
        !(agent.options?.subagentDepth > 0);
      if (
        !live() ||
        ![source.snapshotEvents, agent.followup, agent.cancel].every(
          (fn) => typeof fn === "function",
        ) ||
        !Array.isArray(agent.inbox?.nextTurn) ||
        !Array.isArray(agent.inbox?.nextStep)
      )
        throw Error("DSH session unavailable");
      const listeners = new Set();
      let timer,
        member,
        released = false;
      const subscribe = (fn) => {
        listeners.add(fn);
        timer ??= setInterval(() => {
          for (const listener of listeners) listener();
        }, 200);
        return () => listeners.delete(fn);
      };
      const inbox = {
        subscribe,
        getSnapshot: () => ({
          "next-turn": agent.inbox.nextTurn,
          "next-step": agent.inbox.nextStep,
        }),
      };
      let entries = [];
      const eventSource = {
        subscribe,
        getSnapshot() {
          const next = source.snapshotEvents(0);
          if (!Array.isArray(next)) throw Error("DSH history unavailable");
          // DSH may replace the interior of a history without changing its
          // endpoints. Invalidate the runner's cursor, including on compaction.
          if (
            next.length < entries.length ||
            entries.some((entry, i) => entry.event !== next[i])
          )
            entries = [];
          for (let i = entries.length; i < next.length; i++)
            entries.push({ type: "event", event: next[i] });
          return { entries };
        },
      };
      let request;
      const session = {
        subscribe,
        projections: { faceOf: () => inbox },
        getSnapshot: () => ({
          openState: live() && !released ? "open" : "closed",
          removed: !live() || released,
          running: agent.status === "running",
          awaitingFirstTurn:
            agent.status !== "idle" || agent.phase?.kind === "maintenance",
          pendingSubmissions: [],
        }),
        beginSubmission() {
          const requestId = randomUUID();
          request = { requestId, after: lastSeq(eventSource) };
          return {
            requestId,
            abandon() {
              request = null;
            },
          };
        },
        async prompt(parts, mode, signal, rpcId) {
          if (
            !live() ||
            released ||
            request?.requestId !== rpcId ||
            agent.status !== "idle" ||
            agent.phase?.kind === "maintenance" ||
            agent.inbox.nextTurn.length ||
            agent.inbox.nextStep.length
          )
            throw Error("DSH session changed");
          agent.followup({
            role: "user",
            id: randomUUID(),
            source: { kind: "user", rpcId },
            content: parts,
          });
          return { ok: true };
        },
        async cancel() {
          if (!request || released || !live() || agent.status !== "running")
            return { ok: false };
          const { requestId, after } = request;
          const current = outcome(eventSource, after, requestId);
          if (
            !current.matched ||
            current.completed ||
            foreignPending(
              session.getSnapshot(),
              inbox.getSnapshot(),
              requestId,
            )
          )
            return { ok: false };
          // No await between checking ownership and aborting this phase.
          agent.cancel({ kind: "user" }, { keepInbox: true });
          return { ok: true };
        },
      };
      return {
        enroll(observe) {
          if (!join || released) return;
          if (!member) {
            clearInterval(timer);
            member = join(() => agent.status === "idle", observe);
          }
          return member.turn;
        },
        ready: Promise.resolve({ sessionId: id, session, eventSource }),
        release() {
          released = true;
          member?.release();
          clearInterval(timer);
          listeners.clear();
        },
      };
    },
  };
}
