import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executionHost } from "../src/execution-host.js";

// One sweep polls each unchanged session once, without model/network latency.
async function measure(count, turns, bytes) {
  const root = mkdtempSync(join(tmpdir(), "pq-status-"));
  const scope = { agents: new Map(), sessions: new Map() };
  const host = executionHost(root, scope);
  const polls = [];
  let sent = 0;
  try {
    for (let i = 0; i < count; i++) {
      const id = "s" + i;
      const events = [];
      const session = { snapshotEvents: () => events.slice() };
      scope.sessions.set(id, session);
      scope.agents.set(id, {
        id,
        session,
        status: "idle",
        inbox: { nextTurn: [], nextStep: [] },
        cancel() {
          assert.fail("unexpected cancellation");
        },
        followup(m) {
          sent++;
          this.status = "running";
          events.push(
            { seq: 0, type: "turn/start", data: { turn: 1 } },
            { seq: 1, type: "user/message", data: { source: m.source } },
          );
        },
      });
      const base = {
        operation: "command",
        clientId: "screen",
        session: id,
        sync: true,
      };
      const items = Array.from({ length: turns }, (_, j) => ({
        text: (i + "-" + j).padEnd(bytes, "x"),
      }));
      const ack = await host.execute({
        ...base,
        action: "start",
        commandId: crypto.randomUUID(),
        created: Date.now(),
        expectedRevision: 0,
        runId: null,
        payload: { plan: { name: "Example", items } },
      });
      assert.ok(ack.runId);
      const status = { ...base, action: "status", connected: true };
      const first = await host.execute(status);
      assert.equal(first.run.total, turns);
      polls.push({
        ...status,
        snapshot: first.snapshot,
        runId: first.runId,
        since: first.revision,
        expectedRevision: first.revision,
      });
    }
    const times = [];
    for (let i = 0; i < 110; i++) {
      const start = performance.now();
      for (const poll of polls) {
        const result = await host.execute(poll);
        assert.equal(result.revision, poll.since);
        assert.equal(result.runId, poll.runId);
        assert.equal(result.run, undefined);
      }
      if (i >= 10) times.push(performance.now() - start);
    }
    assert.equal(sent, count);
    times.sort((a, b) => a - b);
    console.log({ count, turns, bytes, medianMs: times[49], p95Ms: times[94] });
  } finally {
    host.close();
    rmSync(root, { recursive: true, force: true });
  }
}
await measure(1, 22, 1024);
await measure(5, 100, 2048);
await measure(5, 100, 16384);
