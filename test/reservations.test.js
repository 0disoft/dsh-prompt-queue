import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setImmediate as tick } from "node:timers/promises";
import { executionHost } from "../src/execution-host.js";
import { HOLD } from "../src/wire.js";

function plan(n) {
  return {
    name: "List",
    items: Array.from({ length: n }, (_, i) => ({
      text: "Prompt " + i,
      review: i === 1,
    })),
  };
}
async function fixture(
  t,
  counts = [1, 1, 88],
  beforeAccept = null,
  background = true,
) {
  const dir = mkdtempSync(join(tmpdir(), "pq-reservation-"));
  const scope = { agents: new Map(), sessions: new Map() };
  let host = executionHost(dir, scope);
  const base = {
    operation: "command",
    session: "a",
    clientId: "screen",
    sync: true,
  };
  const db = new DatabaseSync(join(dir, "runs-v2.sqlite"));
  t.after(() => {
    db.close();
    host.close();
    rmSync(dir, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ["setInterval"] });
  const sent = [];
  for (const [i, id] of ["a", "b", "c"].entries()) {
    const events = [];
    const add = (type, data) => events.push({ seq: events.length, type, data });
    const session = { snapshotEvents: () => events.slice() };
    const agent = {
      id,
      session,
      status: "idle",
      inbox: { nextTurn: [], nextStep: [] },
      followup(m) {
        if (id === "c") beforeAccept?.(host, base);
        sent.push(id);
        this.status = "running";
        add("turn/start", { turn: sent.length });
        add("user/message", { source: m.source });
        this.turn = sent.length;
      },
      cancel() {
        throw Error("unexpected cancel");
      },
      finish() {
        add("assistant/message", {
          turn: this.turn,
          message: {
            role: "assistant",
            content: [{ type: "text", text: "ok" }],
          },
        });
        add("turn/end", { turn: this.turn, reason: { kind: "completed" } });
        this.status = "idle";
      },
    };
    scope.agents.set(id, agent);
    scope.sessions.set(id, session);
    const start = await host.execute({
      ...base,
      session: id,
      action: "start",
      commandId: crypto.randomUUID(),
      created: Date.now(),
      runId: null,
      expectedRevision: 0,
      payload: { background, plan: plan(counts[i]) },
    });
    assert.ok(start.runId);
  }
  const bundle = (payload, clientId = "screen") =>
    host.execute({ ...base, action: "bundle", clientId, payload });
  const list = () => bundle({ mode: "list" });
  const targets = (await list()).sessions.map(
    ({ session, runId, revision }) => ({ session, runId, revision }),
  );
  const request = (n) => ({
    mode: "reserve",
    id: crypto.randomUUID(),
    created: Date.now(),
    targets,
    plan: plan(n),
  });
  const snapshots = () => targets.map(({ session }) => host.read(session));
  const advance = async () => {
    t.mock.timers.tick(200);
    await tick();
  };
  return {
    base,
    host,
    restart() {
      host.close();
      host = executionHost(dir, scope);
      return host;
    },
    scope,
    targets,
    bundle,
    list,
    db,
    request,
    snapshots,
    sent,
    advance,
  };
}

test("87 waiting rejects all 22, then exactly one competing bundle of 13 fits; retries never duplicate", async (t) => {
  const f = await fixture(t);
  const before = f.snapshots();
  for (const mode of ["preview", "reserve"]) {
    const blocked = await f.bundle({ ...f.request(22), mode });
    assert.equal(blocked.details[2].reason, "capacity");
    assert.equal(blocked.details[2].free, 13);
    assert.deepEqual(f.snapshots(), before);
  }
  const a = f.request(13),
    b = f.request(13);
  const [one, two] = await Promise.all([f.bundle(a), f.bundle(b)]);
  assert.ok(one.accepted);
  assert.equal(two.accepted, false);
  assert.deepEqual(
    f.snapshots().map((x) => x.state.pending.length),
    [13, 13, 100],
  );
  assert.deepEqual(await f.bundle(a), one);
  assert.deepEqual(
    await f.bundle({ mode: "receipt", id: a.id, targets: f.targets }),
    one,
  );
  await assert.rejects(f.bundle({ ...a, plan: plan(12) }), { status: 409 });
  assert.equal(
    f.db.prepare("SELECT count(*) AS n FROM reservations").get().n,
    1,
  );
  assert.ok(
    !JSON.stringify(f.db.prepare("SELECT * FROM reservations").all()).includes(
      "Prompt",
    ),
  );
  assert.equal(f.sent.length, 3);
  assert.equal(f.snapshots()[0].state.pending[1].review, true);
});

test("a failed middle write rolls back every checkpoint, revision, live batch and receipt", async (t) => {
  const f = await fixture(t);
  const before = f.snapshots(),
    req = f.request(2);
  f.db.exec(
    "CREATE TRIGGER fail_b BEFORE UPDATE ON runs WHEN NEW.session='b' BEGIN SELECT RAISE(ABORT,'fail b'); END",
  );
  await assert.rejects(f.bundle(req), /fail b/);
  assert.deepEqual(f.snapshots(), before);
  assert.equal(
    (await f.bundle({ mode: "receipt", id: req.id, targets: req.targets }))
      .accepted,
    false,
  );
  assert.deepEqual(
    (await f.list()).sessions.map((x) => x.free),
    [100, 100, 13],
  );
  f.db.exec("DROP TRIGGER fail_b");
  assert.ok((await f.bundle(req)).accepted);
  assert.deepEqual(
    f.snapshots().map((x) => x.state.pending.length),
    [2, 2, 89],
  );
});

test("duplicate sessions, wrong owner, stale revision, missing live agent and disabled profile cannot reserve", async (t) => {
  const f = await fixture(t);
  const req = f.request(2),
    before = f.snapshots();
  await assert.rejects(
    f.bundle({ ...req, targets: [req.targets[0], req.targets[0]] }),
    { status: 400 },
  );
  assert.equal((await f.bundle(req, "other")).details[0].reason, "access");
  const changed = structuredClone(req);
  changed.targets[2].revision++;
  assert.equal((await f.bundle(changed)).details[2].reason, "changed");
  f.scope.agents.delete("b");
  assert.equal((await f.bundle(req)).details[1].reason, "busy");
  await f.bundle({ mode: "settings", enabled: false });
  await assert.rejects(f.bundle(req), { status: 409 });
  assert.deepEqual(f.snapshots(), before);
});
test("a post-commit external input holds only its own session, even with new bundles disabled", async (t) => {
  const f = await fixture(t, [1, 1, 1]);
  const req = f.request(2);
  assert.ok((await f.bundle(req)).accepted);
  await f.bundle({ mode: "settings", enabled: false });
  f.scope.agents.get("b").inbox.nextTurn.push({ source: { rpcId: "foreign" } });
  for (const agent of f.scope.agents.values()) agent.finish();
  await f.advance();
  assert.deepEqual(f.sent, ["a", "b", "c", "a", "c"]);
  assert.equal(f.host.read("b").state.reason, HOLD.external);
  assert.deepEqual((await f.bundle(req)).results, [
    "running",
    "held",
    "running",
  ]);
});

test("the prepared RPC keeps its slot until accepted: 87 waiting leaves 12, not 13", async (t) => {
  let attempt;
  const f = await fixture(t, [1, 1, 88], (host, base) => {
    const targets = ["a", "b", "c"].map((session) => {
      const record = host.read(session);
      return { session, runId: record.state.runId, revision: record.revision };
    });
    attempt = host.execute({
      ...base,
      action: "bundle",
      payload: {
        mode: "reserve",
        targets,
        id: crypto.randomUUID(),
        created: Date.now(),
        plan: plan(13),
      },
    });
  });
  const result = await attempt;
  assert.equal(result.accepted, false);
  assert.equal(result.details[2].reason, "capacity");
  assert.equal(result.details[2].free, 12);
  assert.deepEqual(
    f.snapshots().map((x) => x.state.pending.length),
    [0, 0, 87],
  );
  assert.equal((await f.list()).sessions[2].free, 13);
});
test("one oversized projected checkpoint prevents all three writes", async (t) => {
  const f = await fixture(t);
  const before = f.snapshots();
  const req = f.request(1);
  req.plan.items[0].text = "x".repeat(8 * 1024 * 1024 - 4000);
  const result = await f.bundle(req);
  assert.equal(result.accepted, false);
  assert.equal(result.details[0].reason, undefined);
  assert.equal(result.details[2].reason, "size");
  assert.deepEqual(f.snapshots(), before);
});
test("restart reconciles an accepted group without sending or installing another copy", async (t) => {
  const f = await fixture(t);
  const req = f.request(3);
  assert.ok((await f.bundle(req)).accepted);
  const before = f.snapshots();
  f.restart();
  assert.ok((await f.bundle(req)).accepted);
  assert.deepEqual(f.snapshots(), before);
  assert.equal(f.sent.length, 3);
});
test("individual removal after commit affects only that chat's unsent batch", async (t) => {
  const f = await fixture(t);
  const req = f.request(3);
  await f.bundle(req);
  const [a, b, c] = f.snapshots();
  const result = await f.host.execute({
    ...f.base,
    action: "change",
    commandId: crypto.randomUUID(),
    created: Date.now(),
    expectedRevision: a.revision,
    runId: a.state.runId,
    payload: { key: a.state.pending[0].key, action: "removeBatch" },
  });
  assert.ok(result.revision > a.revision);
  const after = f.snapshots();
  assert.equal(after[0].state.pending.length, 0);
  assert.deepEqual(after[0].state.current, a.state.current);
  assert.deepEqual(after.slice(1), [b, c]);
  assert.equal(f.sent.length, 3);
});

test("a busy session after commit and before foreground confirmation holds without losing unsubmitted turns", async (t) => {
  const f = await fixture(t, [1, 1, 1], null, false);
  const req = f.request(2);
  assert.ok((await f.bundle(req)).accepted);
  for (const agent of f.scope.agents.values()) agent.finish();
  await f.advance();
  f.scope.agents.get("b").status = "running";
  for (const session of ["a", "b", "c"]) {
    const { revision, state } = f.host.read(session);
    await f.host.execute({
      ...f.base,
      session,
      action: "status",
      connected: true,
      expectedRevision: revision,
      runId: state.runId,
    });
  }
  await tick();
  assert.deepEqual(f.sent, ["a", "b", "c", "a", "c"]);
  const held = f.host.read("b").state;
  assert.equal(held.reason, HOLD.external);
  assert.equal(held.pending.length, 2);
  assert.deepEqual((await f.bundle(req)).results, [
    "running",
    "held",
    "running",
  ]);
});

test("ready sessions rotate first place, review and uncertain sessions never take a slot", async (t) => {
  const f = await fixture(t, [1, 1, 1]);
  const req = f.request(5);
  for (const item of req.plan.items) item.review = false;
  await f.bundle(req);
  const finish = async (...sessions) => {
    for (const session of sessions) f.scope.agents.get(session).finish();
    await f.advance();
  };
  await finish("a", "b", "c");
  assert.deepEqual(f.sent.slice(3), ["a", "b", "c"]);
  const b = f.host.read("b");
  await f.host.execute({
    ...f.base,
    session: "b",
    action: "change",
    commandId: crypto.randomUUID(),
    created: Date.now(),
    expectedRevision: b.revision,
    runId: b.state.runId,
    payload: { key: b.state.pending[0].key, action: "review", value: true },
  });
  await finish("a", "b", "c");
  assert.deepEqual(f.sent.slice(6), ["b", "c", "a"]);
  await finish("a", "b", "c");
  assert.equal(f.host.read("b").state.reason, HOLD.review);
  assert.deepEqual(f.sent.slice(9), ["c", "a"]);
  f.scope.agents
    .get("a")
    .inbox.nextTurn.push({ source: { rpcId: "third-party" } });
  await finish("a", "c");
  assert.equal(f.host.read("a").state.reason, HOLD.external);
  assert.deepEqual(f.sent.slice(11), ["c"]);
});

test("a storage failure on one ready session cannot release its RPC or halt healthy siblings", async (t) => {
  const f = await fixture(t, [1, 1, 1]);
  await f.bundle(f.request(2));
  f.db.exec(`CREATE TRIGGER block_b BEFORE UPDATE ON runs WHEN NEW.session='b'
 AND json_extract(NEW.body,'$.phase')='prepared' BEGIN SELECT RAISE(ABORT,'blocked'); END`);
  for (const agent of f.scope.agents.values()) agent.finish();
  await f.advance();
  assert.deepEqual(f.sent, ["a", "b", "c", "a", "c"]);
  assert.equal(f.host.read("b").state.pending.length, 2);
  assert.equal(f.host.read("a").state.current.text, "Prompt 0");
  assert.equal(f.host.read("c").state.current.text, "Prompt 0");
});

test("the profile dispatch switch restores the legacy 200 ms checks without changing reservations", async (t) => {
  const previous = process.env.PQ_PROFILE_DISPATCH;
  process.env.PQ_PROFILE_DISPATCH = "0";
  t.after(() => {
    if (previous === undefined) delete process.env.PQ_PROFILE_DISPATCH;
    else process.env.PQ_PROFILE_DISPATCH = previous;
  });
  const f = await fixture(t, [1, 1, 1]);
  assert.ok((await f.bundle(f.request(2))).accepted);
  for (const agent of f.scope.agents.values()) agent.finish();
  t.mock.timers.tick(50);
  await tick();
  assert.equal(f.sent.length, 3);
  t.mock.timers.tick(150);
  await tick();
  assert.deepEqual(f.sent, ["a", "b", "c", "a", "b", "c"]);
  assert.deepEqual(
    f.snapshots().map((row) => row.state.current.text),
    ["Prompt 0", "Prompt 0", "Prompt 0"],
  );
});

test("expired bundles are rejected before cleanup, even on exact replay", async (t) => {
  const f = await fixture(t),
    doc = f.request(2);
  assert.ok((await f.bundle(doc)).accepted);
  const saved = f.snapshots();
  const real = Date.now();
  t.mock.method(Date, "now", () => real + 8 * 86400000);
  await assert.rejects(f.bundle(doc), { status: 410 });
  await assert.rejects(f.bundle({ ...doc, id: crypto.randomUUID() }), {
    status: 410,
  });
  assert.deepEqual(f.snapshots(), saved);
});

test("removed reservation stays inactive after recovery and a new append in the same run", async (t) => {
  const f = await fixture(t, [1, 1, 2]);
  const req = f.request(1);
  req.targets = [f.targets[2], f.targets[0]];
  assert.ok((await f.bundle(req)).accepted);
  const lookup = () =>
    f.bundle({ mode: "receipt", id: req.id, targets: req.targets });
  const command = async (host, action, payload) => {
    const { state, revision } = host.read("c");
    const result = await host.execute({
      ...f.base,
      session: "c",
      action,
      payload,
      commandId: crypto.randomUUID(),
      created: Date.now(),
      expectedRevision: revision,
      runId: state.runId,
    });
    assert.equal(result.error, undefined);
  };
  const batch = f.host.read("c").state.pending.at(-1);
  await command(f.host, "change", { action: "removeBatch", key: batch.key });
  assert.equal((await lookup()).results[0], "inactive");
  const host = f.restart();
  f.scope.agents.get("c").finish();
  await command(host, "recover", { decision: "done", result: "completed" });
  await command(host, "append", { plan: plan(1) });
  assert.equal(host.read("c").state.pending.length, 2);
  assert.equal((await lookup()).results[0], "inactive");
  assert.notEqual(host.read("c").state.pending.at(-1).batch, batch.batch);
});

test("a deferred commit failure publishes no reservation and retry installs each batch once", async (t) => {
  const f = await fixture(t);
  const req = f.request(2);
  const before = f.snapshots();
  const live = () =>
    Promise.all(
      req.targets.map(({ session }) =>
        f.host.execute({ ...f.base, session, action: "status" }),
      ),
    );
  const screens = await live();
  const receipt = () =>
    f.bundle({ mode: "receipt", id: req.id, targets: req.targets });

  // Let all checkpoint writes and the receipt INSERT succeed. Only COMMIT
  // checks the missing parent, unlike a trigger aborting an individual write.
  f.db.exec(`
    CREATE TABLE required_parent(id INTEGER PRIMARY KEY);
    CREATE TABLE commit_check(id INTEGER REFERENCES required_parent(id)
      DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER check_reservation AFTER INSERT ON reservations
      BEGIN INSERT INTO commit_check VALUES(1); END;
  `);
  await assert.rejects(f.bundle(req), /FOREIGN KEY constraint failed/);
  assert.deepEqual(f.snapshots(), before);
  assert.deepEqual(await live(), screens);
  assert.deepEqual(await receipt(), { accepted: false });
  assert.deepEqual(f.sent, ["a", "b", "c"]);

  f.db.exec("INSERT INTO required_parent VALUES(1)");
  const accepted = await f.bundle(req);
  assert.equal(accepted.accepted, true);
  assert.deepEqual(await receipt(), accepted);
  assert.deepEqual(await f.bundle(req), accepted);
  const after = f.snapshots();
  const visible = await live();
  for (const [i, saved] of after.entries()) {
    assert.equal(saved.revision, before[i].revision + 1);
    const pending = saved.state.pending;
    assert.equal(pending.length, before[i].state.pending.length + 2);
    assert.deepEqual(pending.slice(-2).map((item) => item.text), [
      "Prompt 0",
      "Prompt 1",
    ]);
    assert.deepEqual(
      visible[i].run.pending.map((item) => item.key),
      pending.map((item) => item.key),
    );
  }
  assert.deepEqual(f.sent, ["a", "b", "c"]);
});
