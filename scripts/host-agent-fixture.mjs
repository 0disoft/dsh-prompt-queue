import { apply as mock } from "./fixture.mjs";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { executionHost } from "../src/execution-host.js";
import { outcome, verifiedTurn, lastSeq, foreignPending } from "../src/host.js";
import { setTimeout as sleep } from "node:timers/promises";
export function apply(ctx) {
  mock();
  ctx.inject(["agents", "sessions", "agentDefaultModel"], (scope) => {
    setTimeout(async () => {
      const result = {};
      try {
        const handle = await scope.agents.create({
          agentOptions: scope.agentDefaultModel.currentSelection(),
          meta: { cwd: process.cwd() },
        });
        const a = handle.agent;
        assert.equal(scope.sessions.get(a.id) === a.session, true);
        const eventSource = {
          getSnapshot: () => ({
            entries: a.session
              .snapshotEvents(0)
              .map((event) => ({ type: "event", event })),
          }),
        };
        const binding = { session: { getSnapshot: () => ({}) }, eventSource };
        const send = (rpcId) =>
          a.followup({
            id: crypto.randomUUID(),
            role: "user",
            source: { kind: "user", rpcId },
            content: [{ type: "text", text: "Say OK" }],
          });
        const wait = async (fn) => {
          for (let i = 0; i < 220; i++) {
            if (fn()) return;
            await sleep(30);
          }
          throw Error("host event timed out: " + fn);
        };
        const after = lastSeq(eventSource);
        send("probe-1");
        await wait(
          () =>
            a.status === "idle" &&
            outcome(eventSource, after, "probe-1").completed,
        );
        const proof = verifiedTurn(binding, {
          requestId: "probe-1",
          after,
          conditional: true,
        });
        assert.equal(proof?.none, true);
        result.completed = true;
        const engine = executionHost(process.cwd() + "/queue", scope);
        try {
          const session = a.id;
          const cmd = {
            operation: "command",
            action: "start",
            session,
            clientId: "screen",
            commandId: crypto.randomUUID(),
            created: Date.now(),
            expectedRevision: 0,
            runId: null,
            payload: {
              plan: { name: "Test", items: [{ text: "A" }, { text: "B" }] },
            },
          };
          const receipt = await engine.execute(cmd);
          assert.ok(receipt.runId, JSON.stringify(receipt));
          assert.deepEqual(await engine.execute(cmd), receipt);
          const poll = () =>
            engine.execute({
              operation: "command",
              session,
              action: "status",
              clientId: "screen",
              connected: true,
            });
          await wait(() => engine.read(session).state?.completed === 1);
          const paused = await poll();
          await sleep(650);
          assert.equal(engine.read(session).state.completed, 1);
          assert.equal(engine.read(session).state.pending.length, 1);
          await engine.execute({
            operation: "command",
            session,
            action: "status",
            connected: true,
            clientId: "screen",
            expectedRevision: paused.revision,
            runId: paused.runId,
          });
          await wait(() => engine.read(session).state === null);
          assert.equal((await poll()).run.completed, 2);
          result.hostRun = true;
          const count = Number(process.env.PQ_TURNS);
          const items = Array.from({ length: count }, (_, i) => ({
            text: "Example " + (i + 1),
          }));
          const before = lastSeq(eventSource);
          const next = await engine.execute({
            ...cmd,
            commandId: crypto.randomUUID(),
            created: Date.now(),
            expectedRevision: (await poll()).revision,
            payload: { background: true, plan: { name: "Away", items } },
          });
          assert.ok(next.runId);
          assert.ok(engine.read(session).state.current);
          await engine.execute({
            operation: "command",
            session,
            action: "detach",
            clientId: "screen",
          });
          for (let i = 0; i < 1200 && engine.read(session).state; i++)
            await sleep(50);
          assert.equal(engine.read(session).state, null);
          assert.equal((await poll()).run.completed, count);
          const ids = a.session
            .snapshotEvents(0)
            .filter(
              (e) =>
                e.seq > before &&
                e.type === "user/message" &&
                e.data.source?.rpcId,
            )
            .map((e) => e.data.source.rpcId);
          assert.equal(ids.length, count);
          assert.equal(new Set(ids).size, count);
          result.backgroundTurns = count;
        } finally {
          engine.close();
        }
        const cursor = lastSeq(eventSource);
        send("probe-2");
        await wait(
          () =>
            a.status === "running" &&
            outcome(eventSource, cursor, "probe-2").matched,
        );
        assert.equal(
          verifiedTurn(binding, { requestId: "probe-1", after }),
          null,
        );
        send("external");
        assert.ok(
          foreignPending(
            { pendingSubmissions: [] },
            { "next-turn": a.inbox.nextTurn },
            "probe-2",
          ),
        );
        result.external = true;
        const turn = outcome(eventSource, cursor, "probe-2");
        assert.ok(
          turn.matched &&
            !turn.completed &&
            a.status === "running" &&
            scope.agents.get(a.id) === a,
        );
        a.cancel({ kind: "user" }, { keepInbox: true });
        assert.equal(a.inbox.nextTurn[0]?.source.rpcId, "external");
        await wait(() =>
          a.session
            .snapshotEvents(0)
            .some(
              (e) =>
                e.seq > cursor &&
                e.type === "turn/end" &&
                e.data.reason.kind !== "completed",
            ),
        );
        result.cancel = true;
        await handle.dispose();
        assert.ok(a.lifetimeSignal.aborted && scope.agents.get(a.id) !== a);
        result.disposed = true;
      } catch (e) {
        result.error = e.stack.slice(0, 620);
      }
      writeFileSync(process.env.PQ_REPORT, JSON.stringify(result));
    }, 1350);
  });
}
