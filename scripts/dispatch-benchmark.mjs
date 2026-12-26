import assert from "node:assert/strict";
import { mock } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as settle } from "node:timers/promises";
import { executionHost } from "../src/execution-host.js";

const rounds = Number(process.argv[2] ?? 30);
assert.ok(Number.isInteger(rounds) && rounds > 0);
const delay = 250;
const p95 = (values) =>
  values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
const plan = {
  name: "Benchmark",
  items: Array.from({ length: 22 }, (_, i) => ({ text: String(i) })),
};
const cmd = { operation: "command", clientId: "benchmark", sync: true };
async function measure(count) {
  const root = mkdtempSync(join(tmpdir(), "pq-dispatch-"));
  const scope = { agents: new Map(), sessions: new Map() };
  const samples = [],
    restart = [],
    ids = new Set();
  let time = 0,
    tickStart = 0,
    reads = 0,
    recoveryReads = 0,
    submitted = 0;
  mock.timers.enable({ apis: ["setInterval"] });
  let host;
  for (let i = 0; i < count; i++) {
    const id = "s" + i;
    const events = [];
    const push = (type, data) =>
      events.push({ seq: events.length, type, data });
    const session = {
      snapshotEvents(from) {
        if (!from) reads++;
        return events.slice(from);
      },
    };
    scope.sessions.set(id, session);
    scope.agents.set(id, {
      id,
      session,
      status: "idle",
      inbox: { nextTurn: [], nextStep: [] },
      cancel() {
        assert.fail("cancel");
      },
      followup(m) {
        const value = m.content[0].text;
        assert.equal(this.status, "idle");
        assert.ok(!ids.has(m.source.rpcId), "duplicate RPC");
        ids.add(m.source.rpcId);
        if (value !== "seed") {
          assert.equal(
            value,
            String(this.index++),
            "skipped or reordered step",
          );
          samples.push(time - this.ready + performance.now() - tickStart);
          submitted++;
        }
        this.status = "running";
        this.ready = time + delay;
        push("turn/start", { turn: this.index });
        push("user/message", { source: m.source });
      },
      finish() {
        push("assistant/message", {
          turn: this.index,
          message: {
            role: "assistant",
            content: [{ type: "text", text: "OK" }],
          },
        });
        push("turn/end", { turn: this.index, reason: { kind: "completed" } });
        this.status = "idle";
      },
      reset() {
        events.length = 0;
        this.index = 0;
      },
    });
  }
  async function seed() {
    const targets = [];
    for (const agent of scope.agents.values()) {
      agent.reset();
      const session = agent.id;
      const current = host.read(session);
      const result = await host.execute({
        ...cmd,
        session,
        action: "start",
        commandId: crypto.randomUUID(),
        created: Date.now(),
        expectedRevision: current.revision,
        runId: null,
        payload: {
          background: true,
          plan: { name: "Seed", items: [{ text: "seed" }] },
        },
      });
      assert.ok(result.runId);
      targets.push({ session, runId: result.runId, revision: result.revision });
    }
    const confirmed =
      count === 1
        ? await host.execute({
            ...cmd,
            session: "s0",
            action: "append",
            payload: { plan },
            commandId: crypto.randomUUID(),
            created: Date.now(),
            expectedRevision: targets[0].revision,
            runId: targets[0].runId,
          })
        : await host.execute({
            ...cmd,
            session: "s0",
            action: "bundle",
            payload: {
              mode: "reserve",
              plan,
              targets,
              id: crypto.randomUUID(),
              created: Date.now(),
            },
          });
    assert.ok(count === 1 ? confirmed.revision : confirmed.accepted);
  }
  try {
    host = executionHost(root, scope);
    for (let trial = 0; trial < rounds; trial++) {
      await seed();
      for (let step = 0; step < 300; step++) {
        time += 50;
        for (const agent of scope.agents.values())
          if (agent.status === "running" && agent.ready <= time) agent.finish();
        tickStart = performance.now();
        mock.timers.tick(50);
        await settle();
        if (
          submitted === (trial + 1) * count * 22 &&
          [...scope.agents.values()].every((a) => a.status === "idle") &&
          host.read("s0").state === null
        )
          break;
      }
      for (const agent of scope.agents.values()) {
        assert.equal(agent.index, 22);
        assert.equal(host.read(agent.id).state, null);
      }
      if (trial === 0 || (trial + 1) % 10 === 0)
        console.error(count, trial + 1, Math.round(performance.now()));
    }
    const dispatchReads = reads;
    await seed();
    host.close();
    host = null;
    for (const agent of scope.agents.values()) agent.finish();
    reads = 0;
    for (let i = 0; i < rounds; i++) {
      const start = performance.now();
      host = executionHost(root, scope);
      for (const session of scope.agents.keys()) {
        const view = await host.execute({ ...cmd, session, action: "inspect" });
        assert.equal(view.record.result, "completed");
        assert.equal(view.record.state.pending.length, 22);
      }
      restart.push(performance.now() - start);
      mock.timers.tick(400);
      await settle();
      assert.equal(submitted, rounds * count * 22);
      host.close();
      host = null;
    }
    recoveryReads = reads;
    console.log(
      JSON.stringify({
        count,
        rounds,
        delay,
        submitted,
        p95: p95(samples),
        restartP95: p95(restart),
        dispatchReads,
        recoveryReads,
      }),
    );
  } finally {
    host?.close();
    mock.timers.reset();
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 500,
    });
  }
}
for (const count of [1, 5, 20]) await measure(count);
