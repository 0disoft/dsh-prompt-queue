import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { journal } from "../src/journal.js";
import { createSubmissions } from "../src/submission.js";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pq-batch-"));
  const open = () => journal(dir);
  let store = open();
  const sql = new DatabaseSync(join(dir, "runs.sqlite"));
  t.after(() => {
    store.close();
    sql.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const events = [],
    queue = [];
  let starts = 0,
    inserts = 0;
  const session = { snapshotEvents: () => events };
  const agent = {
    id: "s",
    session,
    status: "idle",
    inbox: {
      nextTurn: queue,
      splice(target, start, n, messages) {
        inserts++;
        assert.equal(target, "next-turn");
        queue.splice(start, n, ...messages);
        events.push({
          type: "agent/inbox/spliced",
          data: { inserted: messages },
        });
      },
    },
    wake() {
      starts++;
    },
  };
  const scope = {
    agents: new Map([["s", agent]]),
    sessions: new Map([["s", session]]),
  };
  const post = (msg) => store.native(scope, msg);
  return {
    agent,
    events,
    queue,
    sql,
    post,
    read: () => store.handle({ session: "s", action: "read" }),
    handle: (msg) => store.handle(msg),
    reopen() {
      store.close();
      store = open();
    },
    get starts() {
      return starts;
    },
    get inserts() {
      return inserts;
    },
  };
}
const request = {
  session: "s",
  operation: "native",
  batchId: "test-1",
  texts: ["a secret sentence", "a secret sentence", "c"],
};
const lookup = {
  session: "s",
  operation: "native",
  action: "status",
  batchId: "test-1",
};
test("replays after restart survive queue drain, reject ID collisions and allow deliberate duplicate text", (t) => {
  const f = fixture(t);
  assert.deepEqual(f.post(request), { added: 3 });
  assert.equal(new Set(f.queue.map((m) => m.source.rpcId)).size, 3);
  const record = f.sql.prepare("select * from native_batches").get();
  assert.deepEqual(
    JSON.parse(record.ids),
    f.queue.map((m) => m.source.rpcId),
  );
  assert.ok(!JSON.stringify(record).includes("a secret sentence"));
  f.queue.length = 0;
  f.reopen();
  assert.deepEqual(f.post(lookup), { added: 3 });
  assert.deepEqual(f.post(request), { added: 3 });
  assert.equal(f.post({ ...request, texts: ["new"] }).error, 422);
  assert.equal(f.post({ ...request, session: "other" }).error, 422);
  assert.equal(f.inserts, 1);
  assert.equal(f.starts, 1);
  assert.deepEqual(f.post({ ...request, batchId: "test-2" }), { added: 3 });
  assert.equal(f.inserts, 2);
  f.sql.exec("UPDATE native_batches SET created=0");
  assert.equal(f.post(lookup).status, "missing");
});
test("lost HTTP response only performs a lookup, a later click generates a different ID", async (t) => {
  const f = fixture(t),
    calls = [];
  const api = createSubmissions(async (msg) => {
    calls.push(msg);
    const response = f.post(msg);
    if (calls.length === 1) throw Error("dropped response");
    return response;
  });
  assert.deepEqual(await api.send(request), { added: 3 });
  assert.equal(calls[1].action, "status");
  assert.equal(calls[0].batchId, calls[1].batchId);
  assert.equal(calls[1].texts, undefined);
  assert.equal(api.pending("s"), null);
  await api.send(request);
  assert.notEqual(calls[0].batchId, calls[2].batchId);
  assert.equal(f.inserts, 2);
});
test("before splice exception survives restart as unknown and cannot be blindly submitted", (t) => {
  const f = fixture(t);
  f.agent.inbox.splice = () => {
    throw Error("before");
  };
  assert.throws(() => f.post(request), /before/);
  f.reopen();
  assert.equal(f.post(request).status, "unknown");
  assert.equal(f.post({ ...request, batchId: "next" }).status, "blocked");
  assert.equal(
    f.post({ ...lookup, action: "acknowledge" }).status,
    "dismissed",
  );
  assert.equal(f.post(request).status, "dismissed");
  assert.equal(f.queue.length, 0);
});
test("uncertain splice with partial history stays blocked, complete evidence reconciles without re-insertion", (t) => {
  const f = fixture(t);
  const insert = f.agent.inbox.splice;
  f.agent.inbox.splice = (...args) => {
    insert(...args);
    throw Error("after");
  };
  assert.throws(() => f.post(request), /after/);
  const messages = f.queue.splice(0);
  f.events.length = 0;
  f.events.push({ type: "user/message", data: messages[1] });
  assert.equal(f.post(request).status, "unknown");
  f.events.push(...messages.map((data) => ({ type: "user/message", data })));
  assert.deepEqual(f.post(lookup), { added: 3 });
  assert.equal(f.inserts, 1);
  assert.equal(f.starts, 0);
});
test("wake failure may only wake the same queued batch, never insert it again", (t) => {
  const f = fixture(t);
  const wake = f.agent.wake;
  f.agent.wake = () => {
    throw Error("wake");
  };
  assert.equal(f.post(request).status, "wake");
  f.reopen();
  assert.equal(f.post(request).status, "wake");
  f.agent.wake = wake;
  f.queue.unshift({ source: { kind: "user", rpcId: "foreign" } });
  assert.equal(f.post({ ...lookup, action: "wake" }).status, "wake");
  assert.equal(f.starts, 0);
  f.queue.shift();
  assert.deepEqual(f.post({ ...lookup, action: "wake" }), { added: 3 });
  assert.deepEqual(f.post({ ...lookup, action: "wake" }), { added: 3 });
  assert.equal(f.starts, 1);
  assert.equal(f.inserts, 1);
});
test("rollback after handoff splice fences the advanced checkpoint until receipt reconciliation", (t) => {
  const f = fixture(t);
  const claim = f.handle({
    action: "start",
    session: "s",
    owner: "test",
    generation: 0,
    revision: 0,
    state: {
      version: 1,
      runId: "run",
      name: "saved",
      total: 2,
      completed: 1,
      skipped: 0,
      reason: "복구 확인",
      pending: [{ key: 2, text: "remaining", review: false }],
    },
  });
  const transfer = {
    ...lookup,
    action: "transfer",
    ...claim,
    owner: "test",
    count: 1,
  };
  f.sql.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE fail_commit(ref INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER fail_mark AFTER UPDATE ON native_batches WHEN NEW.phase='waking' BEGIN INSERT INTO fail_commit VALUES(1); END",
  );
  assert.throws(() => f.post(transfer), /FOREIGN KEY constraint failed/);
  assert.equal(f.read().state.pending.length, 1);
  assert.equal(f.handle({ ...transfer, action: "clear" }).error, 409);
  f.sql.exec("DROP TRIGGER fail_mark");
  f.reopen();
  assert.equal(f.post(transfer).status, "wake");
  assert.equal(f.read().state, null);
  assert.deepEqual(f.post({ ...lookup, action: "wake" }), { added: 1 });
  assert.deepEqual(f.post(transfer), { added: 1 });
  assert.equal(f.inserts, 1);
  assert.equal(f.starts, 1);
});
test("a missing response and missing history never release a retry automatically", async (t) => {
  const f = fixture(t);
  const cache = new Map();
  const storage = () => ({
    getItem: (k) => cache.get(k),
    setItem: (k, v) => cache.set(k, v),
    removeItem: (k) => cache.delete(k),
  });
  let late;
  const post = async (m) => {
    if (!m.action) {
      late = m;
      throw Error("late");
    }
    return f.post(m);
  };
  const first = createSubmissions(post, storage);
  await assert.rejects(first.send(request));
  const refresh = createSubmissions(post, storage);
  assert.equal((await refresh.check("s")).status, "unknown");
  await assert.rejects(refresh.send(request));
  await refresh.check("s", "acknowledge");
  assert.equal(f.post(late).error, 422);
  assert.equal(f.inserts, 0);
});

test("capacity is checked again immediately before the single insertion", (t) => {
  const f = fixture(t);
  let reads = 0;
  Object.defineProperty(f.agent.inbox, "nextTurn", {
    get() {
      if (++reads === 3)
        f.queue.push(...Array.from({ length: 99 }, () => ({})));
      return f.queue;
    },
  });
  assert.deepEqual(f.post(request), { error: 409, available: 1 });
  assert.equal(f.inserts, 0);
  assert.equal(f.post(lookup).status, "missing");
});
test("a failed reservation commit cannot reach the DSH adapter", (t) => {
  const f = fixture(t);
  f.sql.exec(
    "CREATE TRIGGER fail_before BEFORE INSERT ON native_batches BEGIN SELECT RAISE(ABORT,'no disk'); END",
  );
  assert.throws(() => f.post(request), /no disk/);
  assert.equal(f.inserts, 0);
  assert.equal(f.starts, 0);
});
