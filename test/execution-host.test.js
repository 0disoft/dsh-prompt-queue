import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { executionHost } from "../src/execution-host.js";
import { journal } from "../src/journal.js";
import { HOLD } from "../src/wire.js";
import { setImmediate as tick } from "node:timers/promises";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pq-engine-"));
  const events = [],
    sent = [];
  const session = { snapshotEvents: () => events.slice() };
  const agent = {
    id: "s",
    session,
    status: "idle",
    inbox: { nextTurn: [], nextStep: [] },
    followup(m) {
      sent.push(m);
      this.status = "running";
      add("turn/start", { turn: sent.length });
      add("user/message", { source: m.source });
    },
    cancel(cause, options) {
      assert.equal(options.keepInbox, true);
      finish("aborted");
    },
  };
  function add(type, data) {
    events.push({ seq: events.length, type, data });
  }
  function finish(kind = "completed") {
    add("assistant/message", {
      turn: sent.length,
      message: { role: "assistant", content: [{ type: "text", text: "OK" }] },
    });
    add("turn/end", { turn: sent.length, reason: { kind } });
    agent.status = "idle";
  }
  const scope = {
    agents: new Map([["s", agent]]),
    sessions: new Map([["s", session]]),
  };
  let engine;
  t.after(() => {
    engine?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function open() {
    engine?.close();
    engine = executionHost(dir, scope);
    return engine;
  }
  return { dir, open, scope, sent, finish, agent, add };
}
const base = { session: "s", operation: "command", clientId: "first" };
const start = () => ({
  ...base,
  action: "start",
  commandId: crypto.randomUUID(),
  created: Date.now(),
  expectedRevision: 0,
  runId: null,
  payload: { plan: { name: "Run", items: [{ text: "A" }, { text: "B" }] } },
});
const status = { ...base, action: "status", connected: true };
const command = (state, action, payload = {}) => ({
  ...base,
  action,
  commandId: crypto.randomUUID(),
  created: Date.now(),
  expectedRevision: state.revision,
  runId: state.runId,
  payload,
});
test("one host writer and one submission even after simultaneous starts, lost receipt and reload", async (t) => {
  const f = fixture(t),
    host = f.open(),
    request = start();
  assert.throws(() => executionHost(f.dir, f.scope), { status: 423 });
  const [one, two] = await Promise.allSettled([
    host.execute(request),
    host.execute({ ...start(), clientId: "other" }),
  ]);
  assert.equal(one.status, "fulfilled");
  assert.equal(two.status, "rejected");
  assert.equal(f.sent.length, 1);
  assert.deepEqual(await host.execute(request), one.value);
  await assert.rejects(host.execute({ ...request, action: "stop" }), {
    status: 422,
  });
  const current = await host.execute(status);
  assert.equal(current.run.current.text, "A");
  assert.deepEqual(
    await host.execute({ ...command(current, "stop"), clientId: "other" }),
    { error: 423 },
  );
  assert.equal(
    (await host.execute({ ...base, action: "inspect", clientId: "other" }))
      .record.result,
    "owned",
  );
  await host.execute({ ...base, action: "detach" });
  await tick();
  const restarted = f.open();
  assert.deepEqual(await restarted.execute(request), one.value);
  assert.equal(f.sent.length, 1);
  assert.equal(restarted.read("s").state.current.text, "A");
});
test("a finished turn needs a fresh screen poll; stale polls, controls and another tab cannot advance it", async (t) => {
  const f = fixture(t),
    host = f.open();
  t.mock.timers.enable({ apis: ["setInterval"] });
  const receipt = await host.execute(start());
  f.finish();
  t.mock.timers.tick(200);
  await tick();
  const ready = await host.execute(status);
  assert.equal(ready.run.completed, 1);
  await host.execute({
    ...status,
    expectedRevision: receipt.revision,
    runId: receipt.runId,
  });
  await host.execute({
    ...status,
    expectedRevision: ready.revision,
    runId: ready.runId,
    clientId: "other",
  });
  assert.equal((await host.execute(command(receipt, "stop"))).error, 409);
  await tick();
  assert.equal(f.sent.length, 1);
  await host.execute({
    ...status,
    expectedRevision: ready.revision,
    runId: ready.runId,
  });
  await tick();
  assert.deepEqual(
    f.sent.map((m) => m.content[0].text),
    ["A", "B"],
  );
  f.finish();
  t.mock.timers.tick(200);
  await tick();
  assert.equal(host.read("s").state, null);
  assert.equal((await host.execute(status)).run.completed, 2);
});
function seed(dir, current = false) {
  const old = journal(dir);
  const item = {
    key: 1,
    text: "preserved",
    review: true,
    reviewName: "Review",
  };
  const state = {
    version: 1,
    name: "Saved",
    runId: "old",
    total: 1,
    completed: 0,
    skipped: 0,
    reason: "",
    autoResume: true,
    pending: [item],
  };
  if (current)
    Object.assign(state, {
      pending: [],
      current: item,
      requestId: "uncertain",
      after: -1,
      phase: "running",
    });
  const result = old.handle({
    session: "s",
    action: "start",
    state,
    owner: "legacy",
    generation: 0,
    revision: 0,
  });
  assert.equal(result.revision, 1);
  old.close();
}
test("migration is repeatable, leaves original files intact and never enables automatic submission", async (t) => {
  const f = fixture(t);
  seed(f.dir);
  const path = join(f.dir, "runs.sqlite"),
    profile = join(f.dir, "presets.json");
  writeFileSync(profile, "unchanged");
  const bytes = readFileSync(path);
  const h = f.open(),
    saved = h.read("s");
  assert.equal(saved.state.reason, HOLD.recovery);
  assert.equal(saved.state.autoResume, false);
  assert.deepEqual(saved.state.pending, [
    { key: 1, text: "preserved", review: true, reviewName: "Review" },
  ]);
  assert.deepEqual(f.open().read("s"), saved);
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(readFileSync(profile, "utf8"), "unchanged");
  assert.equal(f.sent.length, 0);
});
test("uncertain legacy submission blocks cutover without modifying the legacy queue", (t) => {
  const f = fixture(t);
  seed(f.dir, true);
  assert.throws(() => f.open(), { status: 423 });
  const db = journal(f.dir);
  try {
    assert.equal(
      db.handle({ session: "s", action: "read" }).state.current.text,
      "preserved",
    );
  } finally {
    db.close();
  }
});
test("durable command intent survives a failed acknowledgement without storing plaintext in receipts", async (t) => {
  const f = fixture(t),
    host = f.open(),
    doc = start();
  const db = new DatabaseSync(join(f.dir, "runs-v2.sqlite"));
  try {
    db.exec(
      "CREATE TRIGGER fault BEFORE UPDATE ON commands BEGIN SELECT RAISE(ABORT,'lost'); END",
    );
    await assert.rejects(host.execute(doc), /lost/);
    const record = db.prepare("SELECT * FROM commands").get();
    assert.equal(record.result, null);
    assert.ok(!JSON.stringify(record).includes("Run"));
    await assert.rejects(host.execute(doc), { status: 423 });
    assert.equal(f.sent.length, 1);
  } finally {
    db.close();
  }
});
test("screen lease expires with no next submission and an intact recovery record", async (t) => {
  const f = fixture(t),
    host = f.open();
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  await host.execute(start());
  f.finish();
  t.mock.timers.tick(200);
  await tick();
  const ready = await host.execute({ ...status, connected: false });
  assert.equal(ready.run.completed, 1);
  t.mock.timers.tick(14800);
  await tick();
  assert.equal(
    (await host.execute({ ...base, action: "inspect" })).record.result,
    "ready",
  );
  assert.deepEqual(
    host.read("s").state.pending.map((x) => x.text),
    ["B"],
  );
  assert.equal(f.sent.length, 1);
});
test("receipt lookup is read only and unchanged screen checks omit prompt bodies", async (t) => {
  const f = fixture(t),
    host = f.open(),
    request = start();
  const result = await host.execute(request);
  const { fingerprint } = await import("../src/host-store.js");
  const lookup = {
    ...base,
    commandId: request.commandId,
    action: "receipt",
    digest: fingerprint(request),
  };
  assert.deepEqual(await host.execute(lookup), result);
  await assert.rejects(host.execute({ ...lookup, digest: "different" }), {
    status: 409,
  });
  const view = await host.execute(status);
  assert.ok(view.snapshot);
  const next = await host.execute({ ...status, snapshot: view.snapshot });
  assert.equal(Object.hasOwn(next, "run"), false);
  assert.equal(f.sent.length, 1);
  const db = new DatabaseSync(join(f.dir, "runs-v2.sqlite"), {
    readOnly: true,
  });
  try {
    const row = db
      .prepare("SELECT * FROM run_events WHERE phase='prepared'")
      .get();
    assert.equal(row.rpc, f.sent[0].source.rpcId);
    assert.equal(row.step, view.run.current.key);
    await host.execute(command(view, "stop"));
    assert.deepEqual(db.prepare("SELECT * FROM run_events").all(), []);
  } finally {
    db.close();
  }
});
test("unknown legacy native batches block takeover; profile state is retained", (t) => {
  const f = fixture(t);
  const old = journal(f.dir);
  try {
    f.agent.inbox.splice = () => {
      throw Error("unknown");
    };
    f.agent.wake = () => {};
    assert.throws(
      () =>
        old.native(f.scope, {
          session: "s",
          texts: ["example"],
          batchId: "before",
        }),
      /unknown/,
    );
  } finally {
    old.close();
  }
  assert.throws(() => f.open(), { status: 423 });
  assert.equal(f.sent.length, 0);
});

test("a concurrent status poll cannot hide the other window's ownership", async (t) => {
  const { remoteQueue } = await import("../src/remote-queue.js");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = new EventTarget();
  t.after(() => {
    queue.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  const pending = Promise.withResolvers();
  const queue = remoteQueue(
    async ({ action }) =>
      action === "inspect"
        ? pending.promise
        : { revision: 3, runId: "new", run: null },
    { pending: () => false },
  );

  const inspection = queue.inspect("s");
  queue.watchResume("s");
  await tick();
  pending.resolve({ revision: 2, record: { result: "owned" } });
  assert.deepEqual(await inspection, { result: "owned" });
  assert.equal(queue.get("s"), null);
});

async function awayFixture(t, item = {}) {
  const f = fixture(t);
  const host = f.open();
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const req = start();
  req.payload.background = true;
  Object.assign(req.payload.plan.items[0], item);
  const receipt = await host.execute(req);
  assert.ok(receipt.runId);
  const advance = async (ms = 200) => {
    t.mock.timers.tick(ms);
    await tick();
  };
  const detach = () => host.execute({ ...base, action: "detach" });
  return { ...f, host, advance, detach };
}

test("away permission survives lease expiry, not a review or host restart", async (t) => {
  const f = await awayFixture(t, { review: true });
  await f.advance(15200);
  f.finish();
  await f.advance();
  const view = await f.host.execute({ ...status, clientId: "new" });
  assert.equal(view.run.reason, HOLD.review);
  assert.equal(view.run.background, true);
  assert.equal(f.sent.length, 1);
  const restart = f.open();
  await f.advance();
  assert.equal(restart.read("s").state.reason, HOLD.review);
  assert.equal((await restart.execute(status)).run, null);
  assert.equal(f.sent.length, 1);
});

test("disabling away during a turn preserves it and pauses before the next send", async (t) => {
  const f = await awayFixture(t);
  const view = await f.host.execute(status);
  await f.host.execute(command(view, "disableBackground"));
  assert.equal(f.agent.status, "running");
  f.finish();
  await f.advance();
  const paused = await f.host.execute(status);
  assert.equal(paused.run.background, false);
  assert.equal(paused.run.completed, 1);
  assert.equal(paused.run.reason, HOLD.manual);
  assert.equal(f.sent.length, 1);
  await f.detach();
  await tick();
  assert.equal(f.host.read("s").state.reason, HOLD.manual);
});

test("withdrawn external input blocks unattended sends even after the inbox empties", async (t) => {
  const f = await awayFixture(t);
  await f.detach();
  f.add("agent/inbox/spliced", {
    target: "next-turn",
    inserted: [{ source: { rpcId: "other" } }],
  });
  f.add("agent/inbox/spliced", { target: "next-turn", inserted: [] });
  f.finish();
  await f.advance();
  assert.equal(f.sent.length, 1);
  assert.equal(f.host.read("s").state.reason, HOLD.external);
});

test("only adjacent matching final answers qualify when turn/end arrives first", async (t) => {
  const f = await awayFixture(t, { group: 1 });
  await f.detach();
  for (const source of [
    { kind: "ptc-mode" },
    { kind: "chatgpt-connect-advisor", form: "instructions" },
  ])
    f.add("user/message", { source });
  f.add("turn/end", { turn: 1, reason: { kind: "completed" } });
  f.agent.status = "idle";
  await f.advance();
  assert.equal(f.sent.length, 1);
  f.add("assistant/message", {
    turn: 1,
    message: {
      role: "assistant",
      content: [{ type: "text", text: '{"pq_result":"found"}' }],
    },
  });
  await f.advance();
  assert.equal(f.sent.length, 2);
  f.finish();
  await f.advance();
  assert.equal(f.host.read("s").state, null);
});

test("unrelated late final cannot authorize another turn", async (t) => {
  const f = await awayFixture(t, { group: 1 });
  await f.detach();
  f.add("turn/end", { turn: 1, reason: { kind: "completed" } });
  f.agent.status = "idle";
  await f.advance();
  f.add("assistant/message", {
    turn: 2,
    message: { role: "assistant", content: [] },
  });
  await f.advance(1400);
  assert.equal(f.sent.length, 1);
  assert.equal((await f.host.execute(status)).run.active, false);
  assert.ok(f.host.read("s").state.current);
});

test("reopening the host during an approved execution never grants a new submission", async (t) => {
  const f = await awayFixture(t);
  await f.detach();
  const restart = f.open();
  f.finish();
  await f.advance(16000);
  assert.equal((await restart.execute({ ...status, auto: true })).run, null);
  await f.advance();
  assert.equal(f.sent.length, 1);
  assert.equal(restart.read("s").state.current.text, "A");
});

test("reopen permission alone never keeps a detached execution alive", async (t) => {
  const f = fixture(t);
  const host = f.open();
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const req = start();
  req.payload.autoResume = true;
  await host.execute(req);
  await host.execute({ ...base, action: "detach" });
  await tick();
  f.finish();
  t.mock.timers.tick(18000);
  await tick();
  assert.equal(f.sent.length, 1);
  assert.equal(host.read("s").state.autoResume, true);
  assert.equal(host.read("s").state.current.text, "A");
});

test("losing ownership after the next reservation prevents the next RPC", async (t) => {
  const f = await awayFixture(t);
  await f.detach();
  const db = new DatabaseSync(join(f.dir, "runs-v2.sqlite"));
  try {
    db.exec(`CREATE TRIGGER lose_generation AFTER UPDATE OF body ON runs
      WHEN json_extract(NEW.body,'$.phase')='prepared'
      BEGIN UPDATE runs SET generation=generation+1,revision=revision+1 WHERE session=NEW.session; END;`);
    f.finish();
    await f.advance();
    assert.equal(f.sent.length, 1);
    assert.equal(f.host.read("s").state.phase, "prepared");
    assert.equal((await f.host.execute(status)).run.active, false);
  } finally {
    db.close();
  }
});

async function sharedFixture(t) {
  const f = fixture(t);
  const host = f.open();
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const req = start();
  req.sync = true;
  req.payload.sharedReview = true;
  req.payload.plan.items = [
    { text: "A", review: true },
    { text: "B", review: true },
    { text: "C" },
  ];
  await host.execute(req);
  const advance = async () => {
    f.finish();
    t.mock.timers.tick(200);
    await tick();
  };
  await advance();
  const read = (clientId = "first", options = {}) =>
    host.execute({ ...status, clientId, sync: true, ...options });
  const send = (state, action, payload = state.gate, clientId = "second") => ({
    ...command(state, action, payload),
    clientId,
    sync: true,
  });
  const pump = async () => {
    const view = await read("second");
    await read("second", {
      expectedRevision: view.revision,
      runId: view.runId,
    });
    await tick();
  };
  return { ...f, host, read, send, advance, pump };
}

test("closing the first screen retains exactly one shared approval across handoff and receipt loss", async (t) => {
  const f = await sharedFixture(t);
  const a = await f.read();
  assert.equal(a.gate.stepId, a.run.pending[0].key);
  await f.host.execute({ ...base, action: "detach" });
  t.mock.timers.tick(20000);
  await tick();
  const b = await f.read("second");
  assert.deepEqual(b.gate, a.gate);
  assert.deepEqual(await f.host.execute(f.send(b, "resume", null)), {
    error: 409,
  });
  const approve = f.send(b, "approve");
  const ack = await f.host.execute(approve);
  assert.ok(ack.revision > b.revision);
  const { fingerprint } = await import("../src/host-store.js");
  assert.deepEqual(
    await f.host.execute({
      ...base,
      clientId: "second",
      action: "receipt",
      commandId: approve.commandId,
      digest: fingerprint(approve),
    }),
    ack,
  );
  assert.deepEqual(await f.host.execute(approve), ack);
  await f.pump();
  assert.equal(f.sent.length, 2);
  await f.advance();
  const next = await f.read();
  assert.notEqual(next.gate.gateId, b.gate.gateId);
  assert.deepEqual(await f.host.execute(f.send(next, "approve", b.gate)), {
    error: 409,
  });
  assert.deepEqual(await f.host.execute(f.send(b, "approve")), { error: 409 });
  await f.pump();
  assert.equal(f.sent.length, 2);
  assert.deepEqual((await f.read()).gate, next.gate);
});

for (const [first, second] of [
  ["approve", "approve"],
  ["stop", "approve"],
  ["approve", "stop"],
])
  test("only one shared action wins: " + first + " vs " + second, async (t) => {
    const f = await sharedFixture(t);
    const a = await f.read();
    const b = await f.read("second");
    const [winner, loser] = await Promise.allSettled([
      f.host.execute(f.send(a, first, a.gate, "first")),
      f.host.execute(f.send(b, second)),
    ]);
    assert.equal(winner.status, "fulfilled");
    assert.equal(winner.value.error, undefined);
    assert.equal(loser.reason.status, 409);
    await f.pump();
    assert.equal(f.sent.length, first === "stop" ? 1 : 2);
    assert.equal((await f.read()).run.active, first !== "stop");
  });

test("edits invalidate the displayed gate and missing revisions return a full projection", async (t) => {
  const f = await sharedFixture(t);
  const a = await f.read();
  const change = async (state, action, value) =>
    f.host.execute(
      f.send(state, "change", { key: state.gate.stepId, action, value }),
    );
  await change(a, "edit", "Edited");
  const delta = await f.read("first", {
    snapshot: a.snapshot,
    since: a.revision,
  });
  assert.equal(delta.delta.from, a.revision);
  assert.equal(a.run.pending[0].text, "B");
  assert.equal(delta.delta.patch.pending[0].text, "Edited");
  assert.notEqual(delta.gate.gateId, a.gate.gateId);
  assert.equal(delta.gate.stepId, a.gate.stepId);
  assert.deepEqual(await f.host.execute(f.send(delta, "approve", a.gate)), {
    error: 409,
  });
  await change(delta, "down");
  const full = await f.read("first", {
    snapshot: a.snapshot,
    since: a.revision,
  });
  assert.equal(full.delta, undefined);
  assert.equal(full.run.pending[0].text, "C");
  assert.notEqual(full.gate.stepId, a.gate.stepId);
  assert.deepEqual(await f.host.execute(f.send(full, "approve", delta.gate)), {
    error: 409,
  });
  assert.equal(f.sent.length, 1);
});

test("foreign profile cannot use or resolve another profile's approval", async (t) => {
  const first = await sharedFixture(t);
  const other = fixture(t);
  const second = other.open();
  const a = await first.read();
  const approve = first.send(a, "approve");
  assert.deepEqual(await second.execute(approve), { error: 409 });
  assert.equal((await second.execute({ ...status, sync: true })).run, null);
  assert.deepEqual((await first.read()).gate, a.gate);
  assert.equal(first.sent.length, 1);
  assert.equal(other.sent.length, 0);
});

test("turning off sharing keeps the review and requires a fresh single-screen decision", async (t) => {
  const f = await sharedFixture(t);
  const b = await f.read("second");
  const ack = await f.host.execute(f.send(b, "disableSharing", null));
  assert.ok(ack.revision > b.revision);
  assert.equal((await f.read()).run, null);
  assert.deepEqual(
    await f.host.execute(f.send(b, "approve", b.gate, "first")),
    { error: 423 },
  );
  assert.deepEqual(await f.host.execute(f.send(b, "resume", null)), {
    error: 409,
  });
  const next = await f.read("second");
  assert.equal(next.run.sharedReview, false);
  assert.equal(next.gate, null);
  assert.equal(next.run.reason, HOLD.review);
  assert.equal(f.sent.length, 1);
  const resumed = await f.host.execute(f.send(next, "resume", null));
  assert.ok(resumed.revision > next.revision);
  await f.pump();
  assert.equal(f.sent.length, 2);
});

test("an unresolved previous request cannot be confirmed with approve or resume", async (t) => {
  const f = fixture(t);
  const h = f.open();
  const req = start();
  req.sync = true;
  req.payload.sharedReview = true;
  await h.execute(req);
  await h.execute({ ...base, action: "detach" });
  await tick();
  const view = await h.execute({ ...base, action: "inspect", sync: true });
  assert.ok(view.record.state.current);
  assert.equal(view.gate, null);
  for (const action of ["approve", "resume"]) {
    assert.deepEqual(
      await h.execute({ ...command(view, action), sync: true }),
      { error: 409 },
    );
  }
  assert.equal(h.read("s").state.current.text, "A");
  assert.equal(f.sent.length, 1);
});

test("a blocked shared approval preserves the host's reason while the gate is unchanged", async (t) => {
  const f = await sharedFixture(t);
  const { remoteQueue } = await import("../src/remote-queue.js");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = new EventTarget();
  const q = remoteQueue(async (doc) => {
    const result = await f.host.execute(doc);
    if (result.error)
      throw Object.assign(Error("gate changed"), { rejected: true });
    return result;
  }, { pending: () => false });
  t.after(() => {
    q.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  await q.inspect("s");
  const gate = q.get("s").gate;
  f.agent.inbox.nextTurn.push({ source: { kind: "user" } });
  assert.equal(await q.approve("s", gate), false);
  const blocked = await f.read();
  assert.deepEqual(blocked.gate, gate);
  assert.equal(blocked.run.notice, "다른 대기 메시지가 있습니다.");
  assert.equal(q.get("s").notice, blocked.run.notice);
  assert.equal(f.sent.length, 1);
  f.agent.inbox.nextTurn.length = 0;
  assert.equal(await q.approve("s", gate), true);
  assert.equal(q.get("s").notice, "");
});

test("combined size rejection preserves the host notice for append and pending edits", async (t) => {
  const f = await sharedFixture(t);
  const { remoteQueue } = await import("../src/remote-queue.js");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = new EventTarget();
  const queue = remoteQueue(
    async (doc) => {
      const result = await f.host.execute(doc);
      if (result.error)
        throw Object.assign(Error("session changed"), { rejected: true });
      return result;
    },
    { pending: () => false },
  );
  t.after(() => {
    queue.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  await queue.inspect("s");
  const text = "x".repeat(110000);
  const plan = {
    name: "Batch",
    items: Array.from({ length: 40 }, () => ({ text })),
  };
  assert.equal(await queue.append("s", plan), true);
  const before = await f.read();
  assert.ok(before.run.free >= plan.items.length);
  for (const action of ["append", "edit", "insert"]) {
    const key = before.run.pending[0].key;
    const accepted =
      action === "append"
        ? await queue.append("s", plan)
        : await queue.change("s", key, action, text.repeat(40));
    assert.equal(accepted, false);
    const after = await f.read();
    assert.equal(after.revision, before.revision);
    assert.equal(after.run.pending.length, before.run.pending.length);
    assert.match(after.run.notice, /8 MiB/);
    assert.equal(queue.get("s").notice, after.run.notice);
  }
});

test("a shared edit delta clears a prior client rejection without losing the host notice", async (t) => {
  const f = await sharedFixture(t);
  const { remoteQueue } = await import("../src/remote-queue.js");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = new EventTarget();
  let delta;
  const q = remoteQueue(
    async (doc) => {
      const result = await f.host.execute(JSON.parse(JSON.stringify(doc)));
      if (result.error)
        throw Object.assign(Error("edit rejected"), { rejected: true });
      if (doc.action === "status") delta = result.delta;
      return JSON.parse(JSON.stringify(result));
    },
    { pending: () => false },
  );
  t.after(() => {
    q.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  await q.inspect("s");
  // Keep the weakly cached baseline alive through the successful edit.
  const original = await f.read();
  const key = original.run.pending[0].key;
  assert.equal(await q.change("s", key, "edit", " "), false);
  assert.equal(q.get("s").notice, "edit rejected");
  assert.equal(await q.change("s", key, "edit", "Updated"), true);
  assert.equal(delta.base, original.snapshot);
  assert.equal(original.run.pending[0].text, "B");
  assert.equal(q.get("s").pending[0].text, "Updated");
  assert.equal(q.get("s").notice, (await f.read()).run.notice);
  assert.equal(f.sent.length, 1);
});

test("a second client reconciles lost approval by receipt and never resubmits", async (t) => {
  const f = await sharedFixture(t);
  const { remoteQueue } = await import("../src/remote-queue.js");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = new EventTarget();
  const actions = [];
  const q = remoteQueue(
    async (doc) => {
      actions.push(doc.action);
      const result = await f.host.execute(JSON.parse(JSON.stringify(doc)));
      if (result.error)
        throw Object.assign(Error("rejected"), { rejected: true });
      if (doc.action === "approve") throw Error("lost after acceptance");
      return JSON.parse(JSON.stringify(result));
    },
    { pending: () => false },
  );
  t.after(() => {
    q.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  await q.inspect("s");
  const gate = q.get("s").gate;
  assert.ok(gate);
  assert.equal(await q.approve("s", gate), true);
  assert.deepEqual(actions, ["inspect", "approve", "receipt", "status"]);
  await f.pump();
  await f.advance();
  await q.inspect("s");
  assert.notEqual(q.get("s").gate.gateId, gate.gateId);
  assert.equal(await q.approve("s", gate), false);
  await f.pump();
  assert.equal(f.sent.length, 2);
});

test("restart leaves an earlier uncertain command fenced even with newer settled receipts", async (t) => {
  const f = fixture(t);
  const first = f.open();
  const req = start();
  const ack = await first.execute(req);
  const db = new DatabaseSync(join(f.dir, "runs-v2.sqlite"));
  let digest;
  try {
    digest = db
      .prepare("SELECT digest FROM commands WHERE id=?")
      .get(req.commandId).digest;
    db.prepare("UPDATE commands SET result=NULL WHERE id=?").run(req.commandId);
    db.prepare("INSERT INTO commands VALUES(?,?,?,?)").run(
      "later",
      "other",
      Date.now(),
      JSON.stringify(ack),
    );
  } finally {
    db.close();
  }
  const reopened = f.open();
  const response = await reopened.execute({
    ...base,
    action: "receipt",
    commandId: req.commandId,
    digest,
  });
  assert.deepEqual(response, { error: 423 });
  assert.deepEqual(
    await reopened.execute({
      ...base,
      action: "receipt",
      commandId: "later",
      digest: "other",
    }),
    ack,
  );
  await assert.rejects(reopened.execute(req), { status: 423 });
  assert.equal(f.sent.length, 1);
});

test("a confirmed append survives a lost status refresh without a second write", async (t) => {
  const { remoteQueue } = await import("../src/remote-queue.js");
  const old = globalThis.window;
  globalThis.window = new EventTarget();
  const calls = [];
  const q = remoteQueue(
    async ({ action }) => {
      calls.push(action);
      if (action === "append") return { revision: 2 };
      if (calls.length === 3) throw Error("status offline");
      return {
        revision: calls.length === 1 ? 1 : 2,
        runId: "a",
        run: { active: true, total: calls.length === 1 ? 1 : 2 },
      };
    },
    { pending: () => false },
  );
  t.after(() => {
    q.dispose();
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  });
  await q.inspect("s");
  assert.equal(await q.append("s", { items: [{ text: "B" }] }), true);
  assert.deepEqual(calls, ["inspect", "append", "status", "status"]);
  assert.equal(q.get("s").total, 2);
});
test("older v2 hosts cannot silently discard requested opt-ins", async () => {
  const { checkCapabilities } = await import("../src/remote-queue.js");
  const read = async () => ({
    protocol: 2,
    authority: "host",
    background: true,
  });
  await checkCapabilities(
    { action: "start", payload: { background: true } },
    read,
  );
  for (const doc of [
    { action: "bundle" },
    { action: "start", payload: { sharedReview: true, background: true } },
  ]) {
    await assert.rejects(checkCapabilities(doc, read), { rejected: true });
    await assert.rejects(
      checkCapabilities(doc, async () => {
        throw Error("offline");
      }),
      { rejected: true },
    );
  }
});
test("expired commands and cached receipts cannot be acknowledged as fresh", async (t) => {
  const f = fixture(t),
    host = f.open(),
    doc = start();
  await host.execute(doc);
  t.mock.timers.enable({ apis: ["Date"], now: doc.created + 8 * 86400000 });
  await assert.rejects(host.execute(doc), { status: 410 });
  await assert.rejects(
    host.execute({ ...doc, commandId: crypto.randomUUID() }),
    { status: 410 },
  );
  assert.equal(f.sent.length, 1);
});

test("a non-boolean auto flag cannot initiate recovery of an opted-in run", async (t) => {
  const f = fixture(t);
  const host = f.open();
  const req = start();
  req.payload.autoResume = true;
  await host.execute(req);
  await host.execute({ ...base, action: "detach" });
  await tick();
  f.finish();
  const saved = host.read("s");
  assert.equal(saved.state.autoResume, true);
  for (const auto of ["false", 1, {}, [], null]) {
    await assert.rejects(host.execute({ ...status, auto }), { status: 400 });
    await tick();
    assert.deepEqual(host.read("s"), saved);
  }
  await host.execute({ ...status, auto: false });
  await tick();
  assert.deepEqual(host.read("s"), saved);
  assert.equal(f.sent.length, 1);
  await host.execute({ ...status, auto: true });
  await tick();
  assert.equal(host.read("s").state.completed, 1);
});

test("reservation initialization failure releases both databases and permits retry after repair", (t) => {
  const f = fixture(t);
  const file = join(f.dir, "runs-v2.sqlite");
  const broken = new DatabaseSync(file);
  broken.exec("CREATE TABLE reservations(id TEXT PRIMARY KEY)");
  broken.close();
  const exec = t.mock.method(DatabaseSync.prototype, "exec");
  try {
    assert.throws(() => f.open(), /no such column: created/);
    const handles = new Set(exec.mock.calls.map((call) => call.this));
    assert.equal(handles.size, 2);
    for (const db of handles) assert.equal(db.isOpen, false);
  } finally {
    for (const call of exec.mock.calls) {
      if (call.this.isOpen) call.this.close();
    }
    exec.mock.restore();
  }
  const repair = new DatabaseSync(file);
  repair.exec("DROP TABLE reservations");
  repair.close();
  assert.equal(f.open().read("s").state, null);
  assert.deepEqual(f.sent, []);
});

test("invalid legacy database preserves the SQLite error instead of reporting another owner", (t) => {
  const f = fixture(t);
  const file = join(f.dir, "runs.sqlite");
  const invalid = Buffer.alloc(1024, 65);
  writeFileSync(file, invalid);
  assert.throws(() => f.open(), { errcode: 26 });
  assert.deepEqual(readFileSync(file), invalid);
  assert.deepEqual(f.sent, []);
});

test("an accepted append survives two failed reads and synchronizes without replaying the write", async (t) => {
  const { remoteQueue } = await import("../src/remote-queue.js");
  const { t: translate } = await import("../src/i18n.js");
  const f = fixture(t);
  const host = f.open();
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = new EventTarget();
  const actions = [];
  let outages = 0;
  const queue = remoteQueue(
    async (doc) => {
      actions.push(doc.action);
      if (doc.action === "status" && outages > 0) {
        outages--;
        throw Error("status unavailable");
      }
      const result = await host.execute(JSON.parse(JSON.stringify(doc)));
      if (result.error)
        throw Object.assign(Error("rejected"), { rejected: true });
      return JSON.parse(JSON.stringify(result));
    },
    { pending: () => false },
  );
  try {
    queue.watchResume("s");
    await tick();
    await queue.start("s", start().payload.plan, false);
    assert.equal(queue.get("s").total, 2);
    actions.length = 0;
    outages = 2;
    const added = await queue.append("s", {
      name: "More",
      items: [{ text: "C" }, { text: "D" }],
    });
    assert.equal(added, true);
    assert.deepEqual(actions, ["append", "status", "status"]);
    assert.equal(
      queue.get("s").notice,
      translate(
        "요청은 접수됐지만 최신 상태를 불러오지 못했습니다. 다시 등록하지 마세요.",
      ),
    );
    const accepted = host.read("s");
    assert.deepEqual(
      accepted.state.pending.map((item) => item.text),
      ["B", "C", "D"],
    );
    t.mock.timers.tick(400);
    await tick();
    assert.deepEqual(actions, ["append", "status", "status", "status"]);
    assert.equal(queue.get("s").total, 4);
    assert.ok(!queue.get("s").notice);
    assert.deepEqual(
      queue.get("s").pending.map((item) => item.text),
      ["B", "C", "D"],
    );
    assert.deepEqual(host.read("s"), accepted);
    assert.equal(f.sent.length, 1);
  } finally {
    queue.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  }
});

test("status rechecks the journal across completion and a new run in the same session", async (t) => {
  const f = fixture(t);
  const host = f.open();
  t.mock.timers.enable({ apis: ["setInterval"] });
  const request = start();
  request.payload.plan.items = [{ text: "A" }];
  const first = await host.execute(request);
  const seen = await host.execute(status);
  assert.equal(seen.runId, first.runId);
  const stale = {
    ...status,
    snapshot: seen.snapshot,
    since: seen.revision,
    expectedRevision: seen.revision,
    runId: seen.runId,
  };
  const unchanged = await host.execute({ ...stale, runId: "wrong" });
  assert.equal(unchanged.runId, first.runId);
  assert.equal(unchanged.run, undefined);
  f.finish();
  t.mock.timers.tick(200);
  await tick();
  const done = await host.execute(stale);
  assert.equal(done.runId, null);
  assert.ok(done.revision > first.revision);
  const next = await host.execute({
    ...start(),
    expectedRevision: done.revision,
  });
  assert.ok(next.runId);
  assert.notEqual(next.runId, first.runId);
  const current = await host.execute(stale);
  assert.equal(current.runId, next.runId);
  assert.equal(current.revision, host.read("s").revision);
  assert.equal(current.run.total, 2);
});
