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
    handle: (msg) => store.handle(msg, scope),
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
for (const lost of [false, true]) {
  test(`a delayed submission ${lost ? "failure" : "reply"} cannot cancel a successful wake lookup`, async (t) => {
    const f = fixture(t);
    const wake = f.agent.wake;
    f.agent.wake = () => {
      throw Error("wake failed");
    };
    const original = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const actions = [];
    const api = createSubmissions(async (msg) => {
      actions.push(msg.action ?? "submit");
      const response = f.post(msg);
      if (!msg.action) {
        await original.promise;
        if (lost) throw Error("response lost");
      }
      if (msg.action === "wake") await retry.promise;
      return response;
    });
    const sending = api.send(request);
    assert.equal((await api.check("s")).status, "wake");
    f.agent.wake = wake;
    const waking = api.check("s", "wake");
    original.resolve();
    await assert.rejects(sending);
    retry.resolve();
    assert.deepEqual(await waking, { added: 3 });
    assert.equal(api.pending("s"), null);
    assert.deepEqual(actions, ["submit", "status", "wake"]);
    assert.equal(f.inserts, 1);
    assert.equal(f.starts, 1);
  });
}

for (const action of ["wake", "acknowledge"]) {
  test(`reopening during ${action} waits for the same batch outcome`, async (t) => {
    const f = fixture(t);
    const wake = f.agent.wake;
    f.agent.wake = () => {
      throw Error("wake failed");
    };
    const delay = Promise.withResolvers();
    const actions = [];
    const api = createSubmissions(async (msg) => {
      actions.push(msg.action ?? "submit");
      if (msg.action === action) await delay.promise;
      return f.post(msg);
    });
    await assert.rejects(api.send(request));
    assert.equal(api.pending("s").status, "wake");
    f.agent.wake = wake;
    const first = api.check("s", action);
    const reopened = api.check("s");
    const repeated = api.check("s", action);
    delay.resolve();
    for (const result of await Promise.all([first, reopened, repeated]))
      assert.deepEqual(result, { added: 3 });
    assert.deepEqual(actions, ["submit", action]);
    assert.equal(api.pending("s"), null);
    assert.equal(f.inserts, 1);
    assert.equal(f.starts, action === "wake" ? 1 : 0);
  });
}

function startHandoff(f) {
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
  assert.equal(claim.error, undefined);
  return {
    ...lookup,
    action: "transfer",
    ...claim,
    owner: "test",
    count: 1,
  };
}

test("dismissing an uncertain handoff retires its checkpoint atomically across restarts", (t) => {
  const f = fixture(t);
  const transfer = startHandoff(f);
  const before = f.read();
  const acknowledge = { ...lookup, action: "acknowledge" };
  const insert = f.agent.inbox.splice;
  f.agent.inbox.splice = (...args) => {
    insert(...args);
    throw Error("lost splice result");
  };
  assert.throws(() => f.post(transfer), /lost splice result/);
  f.agent.inbox.splice = insert;
  assert.equal(f.queue.length, 1);
  // DSH drained the queue and no longer has the matching event.
  f.queue.length = 0;
  f.events.length = 0;
  f.reopen();
  assert.equal(f.post(lookup).status, "unknown");
  f.sql.exec(
    "CREATE TRIGGER fail_dismiss BEFORE UPDATE ON native_batches WHEN NEW.phase='dismissed' BEGIN SELECT RAISE(ABORT, 'dismiss write failed'); END",
  );
  assert.throws(() => f.post(acknowledge), /dismiss write failed/);
  f.reopen();
  assert.deepEqual(f.read(), before);
  assert.equal(f.post(lookup).status, "unknown");
  assert.equal(f.handle({ ...transfer, action: "clear" }).error, 409);
  f.sql.exec("DROP TRIGGER fail_dismiss");
  assert.deepEqual(f.post(acknowledge), { status: "dismissed" });
  f.reopen();
  const after = f.read();
  assert.equal(after.state, null);
  assert.equal(after.revision, before.revision + 1);
  for (const message of [lookup, acknowledge, transfer]) {
    assert.deepEqual(f.post(message), { status: "dismissed" });
  }
  assert.deepEqual(f.read(), after);
  assert.equal(f.inserts, 1);
  assert.equal(f.starts, 0);
  assert.equal(f.queue.length, 0);
});

test("rollback after handoff splice fences the advanced checkpoint until receipt reconciliation", (t) => {
  const f = fixture(t);
  const transfer = startHandoff(f);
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

test("dismissing a missing submission leaves another window's open batch intact", async (t) => {
  const f = fixture(t);
  let delayed;
  const api = createSubmissions(async (msg) => {
    if (msg.texts) {
      delayed = msg;
      throw Error("not delivered");
    }
    return f.post(msg);
  });
  await assert.rejects(api.send(request));
  assert.equal(api.pending("s").batchId, delayed.batchId);
  f.agent.wake = () => {
    throw Error("wake failed");
  };
  const other = f.post(request);
  assert.equal(other.status, "wake");
  assert.deepEqual(await api.check("s", "acknowledge"), { status: "dismissed" });
  assert.equal(api.pending("s"), null);
  f.reopen();
  assert.equal(f.post(delayed).error, 422);
  assert.deepEqual(await api.check("s"), other);
  assert.equal(api.pending("s").batchId, request.batchId);
  assert.equal(f.post({ ...request, batchId: "next" }).status, "blocked");
  assert.equal(f.inserts, 1);
  assert.equal(f.queue.length, request.texts.length);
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

const historyOf = (f, action = "list") =>
  f.handle({ operation: "history", action }).items;
test("legacy summaries count verified results separately from confirmation and skips", (t) => {
  const f = fixture(t);
  historyOf(f, "enable");
  const kinds = [
    "done", "confirmed", "none", "invalid", "found", "skip", "auto", "pending",
  ];
  const legacy = {
    total: kinds.length,
    completed: 5,
    manual: 1,
    auto: 1,
    unfinished: 1,
    end: "finished",
    steps: kinds.map((kind) => ({ kind, ms: 0 })),
  };
  f.sql.prepare("INSERT INTO summaries(body) VALUES(?)").run(JSON.stringify(legacy));
  assert.deepEqual(historyOf(f), [
    { ...legacy, completed: 4, unfinished: 2, end: "unknown" },
  ]);
});

function finishNative(f, turn, kind = "completed") {
  const message = f.queue.shift();
  f.events.push(
    { type: "turn/start", data: { turn } },
    { type: "user/message", data: message },
    { type: "turn/end", data: { turn, reason: { kind } } },
  );
}
test("a transferred batch updates one summary in queue order and requires proof for every completion", (t) => {
  const f = fixture(t);
  historyOf(f, "enable");
  const [first, b, c] = [1, 2, 3].map((key) => ({
    key,
    text: "private",
    review: false,
  }));
  const state = {
    version: 1,
    name: "private",
    runId: "private-id",
    total: 3,
    completed: 0,
    skipped: 0,
    reason: "",
    pending: [first, b, c],
  };
  const save = (action, revision, state) =>
    f.handle({
      action,
      session: "s",
      owner: "test",
      generation: revision ? 1 : 0,
      revision,
      state,
    });
  save("start", 0, state);
  save("save", 1, {
    ...state,
    phase: "prepared",
    current: first,
    requestId: "abc",
    after: 0,
    pending: [b, c],
  });
  const version = save("save", 2, {
    ...state,
    completed: 1,
    reason: "일시정지",
    pending: [c, b],
  });
  const handoff = {
    ...lookup,
    ...version,
    action: "transfer",
    owner: "test",
    count: 2,
  };
  assert.deepEqual(f.post(handoff), { added: 2 });
  assert.deepEqual(f.post(handoff), { added: 2 });
  const snapshot = () => {
    const items = historyOf(f);
    assert.equal(items.length, 1);
    assert.doesNotMatch(JSON.stringify(items), /private|test-1|rpcId|session/);
    return items[0];
  };
  assert.equal(snapshot().completed, 1);
  assert.equal(snapshot().transferred, 2);
  finishNative(f, 2);
  f.reopen();
  assert.deepEqual(
    snapshot().steps.map((x) => x.kind),
    ["done", "queued", "done"],
  );
  finishNative(f, 3);
  assert.equal(snapshot().completed, 3);
  assert.equal(snapshot().end, "finished");
  f.events.length = 0;
  assert.equal(snapshot().completed, 3);
});
test("native history is opt-in, bounded, and never treats a wake or cancellation as completion", (t) => {
  const f = fixture(t);
  f.post(request);
  assert.deepEqual(historyOf(f, "enable"), []);
  f.queue.length = 0;
  for (let i = 0; i < 21; i++) f.post({ ...request, batchId: "batch-" + i });
  assert.equal(historyOf(f).length, 20);
  f.queue.splice(0, 60);
  finishNative(f, 1, "cancelled");
  f.events.push(
    { type: "turn/start", data: { turn: 2 } },
    { type: "user/message", data: f.queue.shift() },
  );
  f.queue.length = 0;
  const [item] = historyOf(f);
  assert.deepEqual(
    item.steps.map((x) => x.kind),
    ["interrupted", "taken", "unknown"],
  );
  assert.equal(item.completed, 0);
  assert.deepEqual(historyOf(f, "disable"), []);
  assert.equal(
    f.sql.prepare("SELECT count(*) n FROM summary_links").get().n,
    0,
  );
});

test("expired receipts cannot attach a reused batch ID to an earlier summary", (t) => {
  const f = fixture(t);
  historyOf(f, "enable");
  f.post(request);
  f.queue.length = 0;
  f.sql.exec("UPDATE native_batches SET created=0");
  f.post(request);
  for (let turn = 1; turn <= 3; turn++) finishNative(f, turn);
  const [current, prior] = historyOf(f);
  assert.equal(current.completed, 3);
  assert.equal(prior.completed, 0);
  assert.equal(prior.end, "unknown");
  assert.equal(
    f.sql.prepare("SELECT count(*) n FROM summary_links").get().n,
    0,
  );
});
test("missing sequence numbers keep native summaries open for corrected evidence", (t) => {
  const f = fixture(t);
  historyOf(f, "enable");
  f.post(request);
  for (let turn = 1; turn <= 3; turn++) finishNative(f, turn);
  const [start, message, end, nextStart, nextMessage, nextEnd] = f.events.slice(-9);
  start.seq = 1;
  end.seq = 50;
  nextStart.seq = 51;
  nextMessage.seq = 52;
  nextEnd.seq = 53;
  const [summary] = historyOf(f);
  assert.deepEqual(summary.steps.map((s) => s.kind), ["taken", "done", "done"]);
  assert.equal(summary.completed, 2);
  assert.equal(summary.unfinished, 1);

  start.seq = 48;
  message.seq = 49;
  assert.equal(historyOf(f)[0].completed, 3);
});

test("unrelated, partial and ambiguous event histories cannot prove native completion", (t) => {
  const f = fixture(t);
  historyOf(f, "enable");
  f.post(request);
  const [a, b, c] = f.queue.splice(0);
  const event = (seq, type, data) => f.events.push({ seq, type, data });
  event(1, "turn/start", { turn: 1 });
  event(2, "user/message", a);
  event(4, "turn/end", { turn: 1, reason: { kind: "completed" } });
  event(5, "turn/start", { turn: 2 });
  event(6, "user/message", b);
  event(7, "user/message", c);
  event(8, "turn/end", { turn: 2, reason: { kind: "completed" } });
  event(9, "turn/start", { turn: 3 });
  event(10, "user/message", { source: { rpcId: "foreign" } });
  event(11, "turn/end", { turn: 3, reason: { kind: "completed" } });
  assert.equal(historyOf(f)[0].completed, 0);
});

test("a late lookup cannot erase a newer uncertain submission or unlock a repeat", async (t) => {
  const f = fixture(t);
  const cache = new Map([["pq.batch.s", request.batchId]]);
  const storage = () => ({
    getItem: (key) => cache.get(key),
    setItem: (key, value) => cache.set(key, value),
    removeItem: (key) => cache.delete(key),
  });
  f.post(request);
  let release;
  let attempts = 0;
  const api = createSubmissions(async (msg) => {
    if (!msg.action) {
      attempts++;
      throw Error("lost before receipt");
    }
    const result = f.post(msg);
    if (!release)
      await new Promise((resolve) => {
        release = resolve;
      });
    return result;
  }, storage);
  const old = api.check("s");
  assert.deepEqual(await api.check("s"), { added: 3 });
  await assert.rejects(api.send(request));
  const current = api.pending("s");
  assert.ok(current?.batchId && current.batchId !== request.batchId);
  release();
  await old;
  assert.deepEqual(api.pending("s"), current);
  assert.deepEqual(createSubmissions(f.post, storage).pending("s"), current);
  await assert.rejects(api.send(request));
  assert.equal(attempts, 1);
});

test("a stale discovery cannot restore a dismissed batch after the session is clear", async () => {
  let release;
  const api = createSubmissions(
    async (msg) => {
      if (msg.action === "acknowledge") return { status: "dismissed" };
      if (!release)
        await new Promise((resolve) => {
          release = resolve;
        });
      return { batchId: "first", status: "unknown" };
    },
    () => null,
  );
  const old = api.check("s");
  await api.check("s");
  await api.check("s", "acknowledge");
  release();
  await old;
  assert.equal(api.pending("s"), null);
});

test("a lost older send never looks up a newer request as its own", async () => {
  let rejectFirst, second;
  const lookups = [];
  const api = createSubmissions(
    async (msg) => {
      if (msg.action === "status") {
        lookups.push(msg.batchId);
        return { added: 3 };
      }
      if (!rejectFirst)
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      return new Promise((resolve) => {
        second = resolve;
      });
    },
    () => null,
  );
  const first = api.send(request);
  const id = api.pending("s").batchId;
  await api.check("s");
  const next = api.send(request);
  const pending = api.pending("s");
  rejectFirst(Error("late failure"));
  await assert.rejects(first);
  assert.deepEqual(lookups, [id]);
  assert.deepEqual(api.pending("s"), pending);
  second({ added: 3 });
  assert.deepEqual(await next, { added: 3 });
  assert.equal(api.pending("s"), null);
});

test("native summaries distinguish untracked user input from injected context on both sides of a queued message", (t) => {
  const f = fixture(t);
  historyOf(f, "enable");
  assert.deepEqual(f.post(request), { added: 3 });
  const [a, b, c] = f.queue.splice(0);
  const manual = { source: { kind: "user" } };
  const turns = [
    [manual, a],
    [b, manual],
    [
      { source: { kind: "ptc-mode" } },
      c,
      { source: { kind: "chatgpt-connect-advisor", form: "instructions" } },
    ],
  ];
  for (const [i, messages] of turns.entries()) {
    const turn = i + 1;
    f.events.push({ type: "turn/start", data: { turn } });
    for (const data of messages) f.events.push({ type: "user/message", data });
    f.events.push({
      type: "turn/end",
      data: { turn, reason: { kind: "completed" } },
    });
  }
  const [summary] = historyOf(f);
  assert.equal(summary.completed, 1);
  assert.equal(summary.unfinished, 2);
  assert.deepEqual(summary.steps.map((step) => step.kind), [
    "taken",
    "taken",
    "done",
  ]);
  f.reopen();
  assert.deepEqual(historyOf(f), [summary]);
});
