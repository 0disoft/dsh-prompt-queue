import { measureRun, RUN_LIMIT } from "../src/wire.js";
import { initial, resolvePreset, withCombinations } from "../src/library.js";
import { spawnSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { journal, pack, unpack } from "../src/journal.js";
import { recoveryStore } from "../src/recovery.js";
import { recoveryPreview } from "../src/state.js";
import { createQueue, inspect } from "../src/runner.js";

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "pq-recovery-"));
  let db = journal(dir);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const locks = new Set();
  const manager = {
    async request(key, opts, fn) {
      if (locks.has(key)) return fn(null);
      locks.add(key);
      try {
        await fn({});
      } finally {
        locks.delete(key);
      }
    },
  };
  function store(post, lock = manager) {
    return recoveryStore(async (msg) => {
      const result = db.handle(msg);
      if (result.error) throw Error(String(result.error));
      await post?.(msg);
      return result;
    }, lock);
  }
  return {
    store,
    history: (action = "list") => db.handle({ operation: "history", action }),
    dir,
    reopen() {
      db.close();
      db = journal(dir);
    },
  };
}
function observable(value) {
  const listeners = new Set();
  return {
    value,
    getSnapshot: () => value,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    notify() {
      for (const fn of listeners) fn();
    },
  };
}
function host(id = "s") {
  const eventSource = observable({ entries: [] }),
    inbox = observable({ "next-turn": [], "next-step": [] }),
    requests = [];
  const session = observable({
    openState: "open",
    pendingSubmissions: [],
    running: false,
  });
  session.projections = { faceOf: () => inbox };
  session.cancel = async () => ({ ok: false });
  session.beginSubmission = () => ({
    requestId: crypto.randomUUID(),
    abandon() {},
  });
  session.prompt = async ([part], mode, signal, rpcId) => {
    requests.push({ rpcId, text: part.text });
    return { ok: true };
  };
  const sessions = {
    retain: () => ({
      ready: Promise.resolve({ sessionId: id, session, eventSource }),
      release() {},
    }),
  };
  function push(type, data) {
    const entries = eventSource.value.entries;
    entries.push({ type: "event", event: { type, data, seq: entries.length } });
    eventSource.notify();
  }
  function begin() {
    session.value.running = true;
    push("turn/start", { turn: requests.length });
    push("user/message", {
      source: { kind: "user", rpcId: requests.at(-1).rpcId },
    });
  }
  function end() {
    push("turn/end", { turn: requests.length, reason: { kind: "completed" } });
    session.value.running = false;
    session.notify();
  }
  return { sessions, requests, session, inbox, begin, end, push };
}
const preset = { name: "Repeat", rows: [{ text: "same", repeat: 2 }] };
const state = {
  version: 1,
  name: "test",
  total: 1,
  completed: 0,
  skipped: 0,
  runId: "abc",
  reason: "",
  pending: [{ text: "one", key: 1, review: false }],
};

test("same session excludes another tab, independent sessions can run concurrently", async (t) => {
  const { store } = setup(t);
  const a = store(),
    b = store();
  const first = await a.acquire("s", null, "start", state);
  await assert.rejects(b.acquire("s", null, "start", state), /다른 창/);
  const second = await b.acquire("other", null, "start", state);
  await first.write("clear");
  assert.equal((await b.read("other")).state.runId, "abc");
  first.release();
  second.release();
});

test("two database connections reject stale generations and replay after clear", async (t) => {
  const { dir } = setup(t);
  const a = journal(dir),
    b = journal(dir);
  try {
    const start = {
      session: "s",
      action: "start",
      state,
      owner: "a",
      generation: 0,
      revision: 0,
    };
    const rev = a.handle(start);
    assert.equal(b.handle(start).error, 409);
    const take = {
      ...start,
      ...rev,
      owner: "b",
      expectedRun: "abc",
      action: "recover",
    };
    const next = b.handle(take);
    for (const action of ["save", "clear"])
      assert.equal(a.handle({ ...start, ...rev, action }).error, 409);
    assert.equal(b.handle({ ...take, ...next, action: "clear" }).revision, 3);
    assert.equal(a.handle(start).error, 409);
  } finally {
    a.close();
    b.close();
  }
});

for (const phase of ["before", "accepted", "running", "completed", "partial"]) {
  test(
    "restart at " + phase + " never resends an uncertain step",
    async (t) => {
      const db = setup(t),
        h = host();
      const original = createQueue(
        h.sessions,
        db.store((msg) => {
          if (phase === "before" && msg.state?.current)
            throw Error("lost acknowledgement");
        }),
      );
      const run = original.start("s", preset, [0]);
      await tick();
      if (phase === "before") assert.equal(h.requests.length, 0);
      else assert.equal(h.requests.length, 1);
      if (["running", "completed", "partial"].includes(phase)) h.begin();
      original.dispose();
      await run;
      db.reopen();
      if (["completed", "partial"].includes(phase)) h.end();
      if (phase === "partial") h.session.value.historyWasPartial = true;
      const restored = createQueue(h.sessions, db.store());
      let record = await restored.inspect("s");
      assert.equal(
        record.result,
        phase === "completed"
          ? "completed"
          : phase === "running"
            ? "busy"
            : "unknown",
      );
      if (phase !== "before")
        assert.equal(record.state.requestId, h.requests[0].rpcId);
      const sent = h.requests.length;
      if (phase === "running") {
        h.end();
        record = await restored.inspect("s");
        assert.equal(record.result, "completed");
      }
      // Both bodies are identical, so a fresh RPC ID alone cannot identify the step.
      const first = record.state.current;
      const second = record.state.pending[0];
      assert.equal(first.origin.iteration, 1);
      assert.equal(second.origin.iteration, 2);
      assert.notEqual(first.key, second.key);
      const confirmed = phase === "completed" || phase === "running";
      const resumed = restored.recover(
        "s",
        record,
        confirmed ? "done" : "skip",
      );
      await tick();
      assert.equal(h.requests.length, sent);
      assert.equal(restored.get("s").pending.length, 1);
      assert.deepEqual(restored.get("s").pending[0], second);
      restored.resume("s");
      await tick();
      assert.equal(h.requests.length, sent + 1);
      assert.notEqual(h.requests.at(-1).rpcId, record.state.requestId);
      const active = (await db.store().read("s")).state;
      assert.equal(active.requestId, h.requests.at(-1).rpcId);
      assert.equal(active.current.key, second.key);
      assert.equal(active.current.origin.iteration, 2);
      assert.equal(active.pending.length, 0);
      h.begin();
      h.end();
      const result = await resumed;
      assert.equal(result.status, "완료");
      assert.equal(result.completed, confirmed ? 2 : 1);
      assert.equal(result.skipped, confirmed ? 0 : 1);
      assert.equal(result.cancelled, 0);
      assert.equal(h.requests.length, sent + 1);
      assert.equal(await restored.inspect("s"), null);
    },
  );
}

test("paused changes survive restart with original run identity and review gate", async (t) => {
  const db = setup(t),
    h = host();
  const q = createQueue(h.sessions, db.store());
  const run = q.start("s", preset, [0]);
  await tick();
  h.begin();
  h.end();
  await tick();
  q.change("s", null, "insert", "next");
  q.dispose();
  await run;
  db.reopen();
  const next = createQueue(h.sessions, db.store());
  const record = await next.inspect("s");
  assert.equal(record.result, "ready");
  assert.equal(record.state.completed, 1);
  assert.deepEqual(
    record.state.pending.map((x) => x.text),
    ["next", "same"],
  );
  const resumed = next.recover("s", record);
  await tick();
  assert.equal(next.get("s").reason, "검토 대기");
  assert.equal((await db.store().read("s")).state.runId, record.state.runId);
  next.stop("s");
  await resumed;
  assert.equal(await next.inspect("s"), null);
});
test("a takeover fences a suspended client before its next send", async (t) => {
  const db = setup(t),
    h = host();
  const q = createQueue(h.sessions, db.store());
  const run = q.start("s", preset, [0]);
  await tick();
  h.begin();
  h.end();
  await tick();
  const other = journal(db.dir);
  const before = other.handle({ session: "s", action: "read" });
  const claim = other.handle({
    ...before,
    session: "s",
    action: "recover",
    expectedRun: before.state.runId,
    owner: "new",
  });
  assert.ok(claim.generation > before.generation);
  q.resume("s");
  await run;
  assert.equal(h.requests.length, 1);
  assert.match(q.get("s").status, /저장 실패/);
  assert.deepEqual(
    other.handle({ session: "s", action: "read" }).state,
    before.state,
  );
  other.close();
});
test("different sessions keep separate requests and stop independently", async (t) => {
  const db = setup(t),
    a = host("a"),
    b = host("b");
  const q = createQueue(
    { retain: (id) => (id === "a" ? a : b).sessions.retain() },
    db.store(),
  );
  const first = q.start("a", preset),
    second = q.start("b", preset);
  await tick();
  assert.equal(a.requests.length, 1);
  assert.equal(b.requests.length, 1);
  assert.notEqual(a.requests[0].rpcId, b.requests[0].rpcId);
  q.stop("a");
  await first;
  b.begin();
  b.end();
  await tick();
  assert.equal(b.requests.length, 2);
  assert.equal((await db.store().read("b")).state.completed, 1);
  assert.equal((await db.store().read("a")).state, null);
  q.stop("b");
  await second;
});
test("pause while admission is being persisted abandons the unsent request", async (t) => {
  const db = setup(t),
    h = host();
  let pause = true;
  const q = createQueue(
    h.sessions,
    db.store((msg) => {
      if (pause && msg.state?.current) {
        pause = false;
        q.pause("s");
      }
    }),
  );
  const run = q.start("s", preset);
  await tick();
  assert.equal(h.requests.length, 0);
  const record = await db.store().read("s");
  assert.equal(record.state.pending.length, 2);
  assert.equal(record.state.current, undefined);
  q.resume("s");
  await tick();
  assert.equal(h.requests.length, 1);
  q.stop("s");
  await run;
});
test("committed records survive process exit without dispose, including the last completed checkpoint", (t) => {
  const db = setup(t);
  const source = new URL("../src/journal.js", import.meta.url).href;
  const script = `
 import {journal} from ${JSON.stringify(source)}
 const db=journal(process.argv[1])
 const input=JSON.parse(process.argv[2])
 const result=db.handle(input)
 if(result.error)throw Error('write failed')
 // No database close, client dispose, or final queue save.
 process.exit(17)
 `;
  for (const phase of ["ready", "prepared", "accepted", "running", "paused"]) {
    const stored = structuredClone(state);
    stored.phase = phase;
    if (phase === "paused") {
      stored.completed = 1;
      stored.total = 2;
      stored.reason = "검토 대기";
    } else if (phase !== "ready") {
      stored.current = stored.pending.shift();
      stored.requestId = "test-request";
      stored.after = -1;
    }
    const input = {
      action: "start",
      session: phase,
      generation: 0,
      revision: 0,
      owner: "fixture",
      state: stored,
    };
    const child = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script, db.dir, JSON.stringify(input)],
      { encoding: "utf8", timeout: 15000, windowsHide: true },
    );
    assert.equal(child.status, 17, child.stderr);
    const reader = journal(db.dir);
    try {
      assert.deepEqual(
        reader.handle({ action: "read", session: phase }).state,
        stored,
      );
    } finally {
      reader.close();
    }
  }
});
test("one qualifying result persists across restart and terminates only its own group", async (t) => {
  const db = setup(t),
    h = host();
  const q = createQueue(h.sessions, db.store());
  const run = q.start(
    "s",
    {
      name: "audit",
      rows: [
        { text: "check", repeat: 5, earlyStop: true },
        { text: "next", repeat: 1 },
      ],
    },
    [0],
  );
  async function clean() {
    await tick();
    h.begin();
    h.push("assistant/message", {
      turn: h.requests.length,
      message: {
        role: "assistant",
        content: [{ type: "text", text: '{"pq_result":"none"}' }],
      },
    });
    h.end();
    await tick();
  }
  await clean();
  q.dispose();
  await run;
  db.reopen();
  const next = createQueue(h.sessions, db.store());
  const record = await next.inspect("s");
  assert.equal(record.state.prior, 1);
  const resumed = next.recover("s", record);
  await tick();
  next.resume("s");
  await clean();
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].text, "next");
  assert.equal(next.get("s").autoSkipped, 3);
  next.stop("s");
  await resumed;
});
test("journal compresses repeated text and reads old records", (t) => {
  const sample = {
    name: "repeated",
    pending: Array.from({ length: 100 }, (_, key) => ({
      text: "테스트".repeat(100),
      key,
      review: false,
    })),
  };
  const plain = JSON.stringify(sample),
    compact = pack(sample);
  assert.deepEqual(unpack(plain), sample);
  assert.deepEqual(unpack(compact), sample);
  assert.ok(Buffer.byteLength(compact) < Buffer.byteLength(plain) / 10);
  t.diagnostic(
    JSON.stringify({
      plain: Buffer.byteLength(plain),
      compact: Buffer.byteLength(compact),
    }),
  );
});
async function interrupted(db, h) {
  const queue = createQueue(h.sessions, db.store());
  const done = queue.start("s", preset, [0]);
  await tick();
  h.begin();
  h.end();
  await tick();
  queue.dispose();
  await done;
  return queue.inspect("s");
}

test("recovery admission waits for the first checkpoint but not the rest of the run", async (t) => {
  const db = setup(t),
    h = host();
  const record = await interrupted(db, h);
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const q = createQueue(
    h.sessions,
    db.store((msg) => (msg.action === "save" ? gate : undefined)),
  );
  let ready = false;
  const admission = q.admitRecovery("s", record, "done").then((result) => {
    ready = true;
    return result;
  });
  await tick();
  assert.equal(ready, false);
  q.resume("s");
  assert.equal(q.get("s").reason, "검토 대기");
  assert.equal(h.requests.length, 1);
  release();
  const { done } = await admission;
  assert.equal(q.get("s").reason, "검토 대기");
  assert.equal(q.get("s").active, true);
  assert.equal(h.requests.length, 1);
  q.stop("s");
  await done;
});
for (const failure of [
  "locked",
  "lost receipt",
  "wrong session",
  "stale record",
])
  test("admission failure: " + failure, async (t) => {
    const db = setup(t),
      h = host();
    const record = await interrupted(db, h);
    const store = db.store((msg) => {
      if (failure === "lost receipt" && msg.action === "save")
        throw Error("lost");
    });
    const other =
      failure === "locked" ? await store.acquire("s", record, "recover") : null;
    if (failure === "stale record") record.revision--;
    const wrong = host("elsewhere");
    const q = createQueue(
      failure === "wrong session" ? wrong.sessions : h.sessions,
      store,
    );
    await assert.rejects(q.admitRecovery("s", record, "done"));
    assert.equal(q.get("s").active, false);
    assert.equal(h.requests.length, 1);
    assert.equal(wrong.requests.length, 0);
    other?.release();
    const next = await store.read("s");
    assert.equal(next.state.pending.length, 1);
    if (failure === "wrong session")
      assert.equal(next.revision, record.revision);
    const acquired = await store.acquire("s", next, "recover");
    acquired.release();
  });
test("unknown admission after an interrupted final turn cannot resend it", async (t) => {
  const db = setup(t),
    h = host();
  const q = createQueue(h.sessions, db.store());
  const run = q.start("s", { name: "one", rows: [{ text: "one", repeat: 1 }] });
  await tick();
  q.dispose();
  await run;
  const next = createQueue(h.sessions, db.store());
  const record = await next.inspect("s");
  assert.equal(record.result, "unknown");
  const { done } = await next.admitRecovery("s", record, "skip");
  await done;
  assert.equal(next.get("s").skipped, 1);
  assert.equal(next.get("s").active, false);
  assert.equal(h.requests.length, 1);
  assert.equal(await next.inspect("s"), null);
});

test("lost prepare acknowledgement reconciles without sending or retrying", async (t) => {
  const db = setup(t),
    h = host(),
    seen = [];
  const q = createQueue(
    h.sessions,
    db.store((msg) => {
      seen.push(msg.action);
      if (msg.state?.phase === "prepared") throw Error("lost");
    }),
  );
  await q.start("s", preset);
  assert.equal(h.requests.length, 0);
  assert.match(q.get("s").status, /응답이 유실/);
  assert.deepEqual(seen, ["read", "start", "save", "read"]);
  db.reopen();
  assert.equal((await db.store().read("s")).state.phase, "prepared");
});

test("pause during initial claim is persisted before submission", async (t) => {
  const db = setup(t),
    h = host();
  const q = createQueue(
    h.sessions,
    db.store((msg) => {
      if (msg.action === "start") q.pause("s");
    }),
  );
  const done = q.start("s", preset);
  await tick();
  assert.equal((await db.store().read("s")).state.phase, "paused");
  assert.equal(h.requests.length, 0);
  q.stop("s");
  await done;
});

test("patches require a matching owner, generation, revision and valid step keys", (t) => {
  const db = journal(setup(t).dir);
  try {
    const identity = { session: "s", owner: "a" };
    const receipt = db.handle({
      ...identity,
      action: "start",
      generation: 0,
      revision: 0,
      state,
    });
    const patch = {
      ...identity,
      ...receipt,
      action: "save",
      encoding: "delta",
      state: { runId: "abc", current: null, reason: "paused" },
    };
    for (const changes of [{ owner: "b" }, { generation: 0 }, { revision: 0 }])
      assert.equal(db.handle({ ...patch, ...changes }).error, 409);
    for (const order of [[99], [1, 1]])
      assert.equal(
        db.handle({ ...patch, state: { ...patch.state, order } }).error,
        400,
      );
    assert.equal(db.handle(patch).revision, 2);
    assert.equal(db.handle(patch).error, 409);
    assert.equal(
      db.handle({ action: "read", session: "s" }).state.reason,
      "paused",
    );
  } finally {
    db.close();
  }
});

test("hosts without patch support receive full checkpoints", async () => {
  const messages = [];
  const store = recoveryStore(
    async (msg) => {
      if (msg.action === "read")
        return { generation: 0, revision: 0, state: null };
      messages.push(msg);
      return { generation: 1, revision: messages.length };
    },
    { request: async (key, opts, fn) => fn({}) },
  );
  const handle = await store.acquire("s", null, "start", state);
  try {
    await handle.write("save", { ...state, reason: "paused" });
  } finally {
    handle.release();
  }
  assert.equal(messages.length, 2);
  for (const msg of messages) {
    assert.equal(msg.encoding, undefined);
    assert.deepEqual(msg.state.pending, state.pending);
  }
});
test("saved full cycle waits for approval before turns 2 and 7, including after restart", async (t) => {
  const doc = initial(),
    combo = doc.combos[0];
  const partId = combo.partIds[0];
  combo.gates = [
    { name: "초안 뒤", partId, rowId: doc.list[0].rows[0].rowId },
    { name: "안내문 목록 끝", partId, partEnd: true },
  ];
  const saved = withCombinations(JSON.parse(JSON.stringify(doc)));
  const plan = resolvePreset(
    saved.combos[0],
    new Map(saved.library.map((x) => [x.id, x])),
    new Map(saved.list.map((x) => [x.id, x])),
  );
  const db = setup(t),
    h = host();
  let q = createQueue(h.sessions, db.store()),
    done = q.start("s", plan);
  await tick();
  for (let i = 1; i <= 6; i++) {
    assert.equal(h.requests.length, i);
    h.begin();
    h.end();
    await tick();
    if (i !== 1 && i !== 6) continue;
    const name = i === 1 ? "초안 뒤" : "안내문 목록 끝";
    assert.equal(q.get("s").waitingReview, name);
    assert.equal(h.requests.length, i);
    q.dispose();
    await done;
    db.reopen();
    q = createQueue(h.sessions, db.store());
    const record = await q.inspect("s");
    assert.equal(record.state.waitingReview, name);
    done = q.recover("s", record);
    await tick();
    assert.equal(q.get("s").reason, "검토 대기");
    assert.equal(q.get("s").waitingReview, name);
    assert.equal(h.requests.length, i);
    q.resume("s");
    await tick();
    assert.equal(h.requests.length, i + 1);
  }
  assert.equal(q.get("s").current.task.title, "제목");
  q.stop("s");
  await done;
});

function verifyTotals(item) {
  assert.equal(
    item.completed + item.auto + item.manual + item.unfinished,
    item.total,
  );
  assert.equal(item.steps.length, item.total);
  assert.ok(item.ms >= 0 && item.steps.every((s) => s.ms >= 0));
}
async function finishMock(h, text) {
  await tick();
  h.begin();
  if (text)
    h.push("assistant/message", {
      turn: h.requests.length,
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
  h.end();
  await tick();
}
test("profile summaries opt in, trim to twenty and erase on disable", async (t) => {
  const db = setup(t),
    h = host(),
    q = createQueue(h.sessions, db.store());
  async function once() {
    const done = q.start("s", {
      name: "SECRET",
      rows: [{ text: "SECRET/token", repeat: 1 }],
    });
    await finishMock(h, "SECRET response");
    await done;
  }
  await once();
  assert.deepEqual(db.history(), { enabled: false, items: [] });
  db.history("enable");
  for (let i = 0; i < 21; i++) await once();
  db.reopen();
  const { items } = db.history();
  assert.equal(items.length, 20);
  for (const item of items) {
    verifyTotals(item);
    assert.equal(item.end, "finished");
    assert.equal(item.steps[0].kind, "done");
  }
  assert.doesNotMatch(
    JSON.stringify(items),
    /SECRET|token|session|requestId|runId|key/,
  );
  const run = q.start("s", preset);
  await tick();
  db.history("disable");
  db.history("enable");
  q.stop("s");
  await run;
  assert.deepEqual(db.history().items, []);
  db.history("disable");
  await once();
  assert.deepEqual(db.history(), { enabled: false, items: [] });
});

test("history reuses the decoded delta base and records the updated checkpoint", async (t) => {
  const db = setup(t);
  db.history("enable");
  const store = db.store();
  const handle = await store.acquire("s", null, "start", state);
  assert.equal(typeof handle.release, "function");
  t.after(handle.release);
  const parse = t.mock.method(JSON, "parse");
  try {
    await handle.write("save", {
      ...state,
      current: state.pending[0],
      pending: [],
      requestId: "request",
      after: 0,
    });
    const checkpoints = parse.mock.calls.filter(
      (call) => call.result?.runId === state.runId,
    );
    assert.equal(checkpoints.length, 1);
  } finally {
    parse.mock.restore();
  }
  assert.deepEqual((await store.read("s")).state.current, state.pending[0]);
  await handle.write("save", { ...state, pending: [], completed: 1 });
  await handle.write("clear");
  const history = db.history();
  assert.ok("items" in history);
  const [summary] = history.items;
  assert.equal(summary.end, "finished");
  assert.equal(summary.steps.length, 1);
  assert.equal(summary.steps[0].kind, "done");
});

test("conditional summaries preserve format errors, early stop and confirmed outcomes across recovery", async (t) => {
  const db = setup(t),
    h = host();
  db.history("enable");
  let q = createQueue(h.sessions, db.store());
  const run = q.start("s", {
    name: "check",
    rows: [
      { text: "secret", repeat: 5, earlyStop: true },
      { text: "final", repeat: 1 },
    ],
  });
  await finishMock(h, "bad marker");
  await finishMock(h, '{"pq_result":"found"}');
  await finishMock(h, '{"pq_result":"none"}');
  q.dispose();
  await run;
  db.reopen();
  q = createQueue(h.sessions, db.store());
  h.begin();
  h.push("assistant/message", {
    turn: 4,
    message: {
      role: "assistant",
      content: [{ type: "text", text: '{"pq_result":"none"}' }],
    },
  });
  h.end();
  const record = await q.inspect("s");
  assert.equal(record.result, "completed");
  const [{ state: projected }] = recoveryPreview(record);
  assert.equal(projected.autoSkipped, 1);
  assert.equal(projected.pending[0].text, "final");
  const resumed = q.recover("s", record, "done");
  await tick();
  assert.deepEqual(q.get("s").pending, projected.pending);
  assert.equal(h.requests.length, 4);
  q.resume("s");
  await finishMock(h);
  await resumed;
  const [item] = db.history().items;
  verifyTotals(item);
  assert.equal(item.recovered, true);
  assert.deepEqual(
    item.steps.map((x) => x.kind),
    ["invalid", "found", "none", "none", "auto", "done"],
  );
});
test("manual stop, manual omission, error and recovery discard retain separate outcomes", async (t) => {
  const db = setup(t),
    h = host(),
    q = createQueue(h.sessions, db.store());
  db.history("enable");
  const run = q.start("s", preset);
  await tick();
  q.change("s", q.get("s").pending[0].key, "skip");
  q.stop("s");
  await run;
  h.session.prompt = async () => ({ ok: false });
  await q.start("s", preset);
  const record = await q.inspect("s");
  await q.discard("s", record);
  const items = db.history().items;
  assert.deepEqual(
    items.map((x) => x.end),
    ["discarded", "error", "stopped"],
  );
  for (const item of items) verifyTotals(item);
  assert.equal(items[2].manual, 1);
  assert.equal(items[2].unfinished, 1);
  assert.equal(items[1].unfinished, 2);
});

test("cancellation after a pending edit retains numeric summary only", async (t) => {
  const db = setup(t),
    h = host();
  db.history("enable");
  h.session.cancel = async () => ({ ok: true });
  const q = createQueue(h.sessions, db.store());
  const done = q.start("s", preset);
  await tick();
  h.begin();
  await tick();
  assert.ok(q.change("s", null, "insert", "do not store this instruction"));
  await q.cancel("s");
  await done;
  const [item] = db.history().items;
  verifyTotals(item);
  assert.equal(item.end, "cancelled");
  assert.equal(item.unfinished, 3);
  assert.doesNotMatch(JSON.stringify(item), /instruction|same|Repeat/);
});
test("manual completion of an uncertain request is not a model report", async (t) => {
  const db = setup(t),
    h = host();
  db.history("enable");
  const q = createQueue(h.sessions, db.store());
  const first = q.start("s", preset);
  await tick();
  q.dispose();
  await first;
  db.reopen();
  const next = createQueue(h.sessions, db.store());
  const record = await next.inspect("s");
  assert.equal(record.result, "unknown");
  const done = next.recover("s", record, "done");
  await tick();
  next.resume("s");
  await finishMock(h);
  await done;
  const [item] = db.history().items;
  verifyTotals(item);
  assert.deepEqual(
    item.steps.map((x) => x.kind),
    ["confirmed", "done"],
  );
});

for (const action of ["stop", "dispose", "skip"])
  test("external hold save does not lose " + action, async (t) => {
    const db = setup(t),
      h = host();
    let held = false;
    const store = db.store((msg) => {
      if (msg.state?.completed === 1) h.session.value.running = true;
      if (msg.state?.reason !== "외부 입력 확인") return;
      held = true;
      if (action === "skip") q.change("s", q.get("s").pending[0].key, "skip");
      else q[action]("s");
    });
    const q = createQueue(h.sessions, store);
    const done = q.start("s", preset);
    await tick();
    h.begin();
    h.end();
    await tick();
    assert.ok(held);
    assert.equal(q.get("s").active, false);
    const result = await done;
    assert.equal(h.requests.length, 1);
    assert.equal(result.skipped, action === "skip" ? 1 : 0);
    assert.equal(!!(await store.read("s")).state, action === "dispose");
    const previous = await store.read("s");
    const handle = await store.acquire(
      "s",
      previous.state ? previous : null,
      previous.state ? "recover" : "start",
      previous.state ?? state,
    );
    handle.release();
  });

for (const outcome of ["accepted", "rejected", "stop", "dispose"]) {
  test("turn/end before cancel reply: " + outcome, async (t) => {
    const db = setup(t),
      h = host();
    db.history("enable");
    const q = createQueue(h.sessions, db.store());
    let reply;
    h.session.cancel = () => {
      h.push("turn/end", { turn: 1, reason: { kind: "aborted" } });
      h.session.value.running = false;
      return new Promise((resolve) => {
        reply = resolve;
      });
    };
    const done = q.start("s", preset);
    await tick();
    h.begin();
    await tick();
    const cancel = q.cancel("s");
    await tick();
    assert.equal(q.get("s").active, true);
    assert.deepEqual(db.history().items, []);
    if (outcome === "stop" || outcome === "dispose") {
      q[outcome]("s");
      await tick();
      assert.equal(q.get("s").active, false);
    }
    reply({ ok: outcome !== "rejected" });
    await cancel;
    const result = await done;
    assert.equal(h.requests.length, 1);
    assert.equal(
      !!(await db.store().read("s")).state,
      ["rejected", "dispose"].includes(outcome),
    );
    if (outcome === "accepted") assert.match(result.status, /취소/);
    const expected = {
      accepted: ["cancelled"],
      rejected: ["error"],
      stop: ["stopped"],
      dispose: [],
    };
    assert.deepEqual(
      db.history().items.map((x) => x.end),
      expected[outcome],
    );
  });
}

for (const action of ["edit", "insert"])
  test(
    "live " +
      action +
      " during named review preserves queue on oversized paused save",
    async (t) => {
      const db = setup(t),
        h = host(),
        store = db.store(),
        q = createQueue(h.sessions, store);
      const doc = initial(),
        p = doc.list[0];
      p.gates = Array.from({ length: 5 }, (_, i) => ({
        name: String(i) + "검".repeat(79),
        rowId: p.rows[0].rowId,
      }));
      const plan = resolvePreset(p, new Map(doc.library.map((x) => [x.id, x])));
      const done = q.start("s", plan);
      await finishMock(h);
      const before = q.get("s");
      assert.equal(before.reason, "검토 대기");
      const saved = await store.read("s");
      const key = action === "insert" ? null : before.pending[0].key;
      const rows =
        action === "insert"
          ? [{ key: 7, text: "", review: false }, ...before.pending]
          : before.pending.map((item, i) => (i ? item : { ...item, text: "" }));
      const value = "x".repeat(RUN_LIMIT - measureRun(plan.name, rows, "s"));
      assert.equal(q.change("s", key, action, value), false);
      await tick();
      assert.match(q.get("s").notice, /8 MiB/);
      assert.deepEqual(q.get("s").pending, before.pending);
      assert.equal(q.get("s").waitingReview, before.waitingReview);
      assert.deepEqual(await store.read("s"), saved);
      assert.equal(q.change("s", key, action, "valid"), true);
      await tick();
      assert.equal((await store.read("s")).state.pending[0].text, "valid");
      assert.equal(h.requests.length, 1);
      q.stop("s");
      await done;
    },
  );

for (const kind of [
  "pending",
  "inbox",
  "context",
  "running",
  "awaitingFirstTurn",
  "finished",
]) {
  test(
    "manual " +
      kind +
      " during prepare preserves the unsent step and requires resume",
    async (t) => {
      const db = setup(t),
        h = host(),
        inbox = h.session.projections.faceOf("inbox");
      let once = true,
        abandoned = 0;
      const begin = h.session.beginSubmission;
      h.session.beginSubmission = () => ({
        ...begin(),
        abandon() {
          abandoned++;
        },
      });
      const store = db.store((msg) => {
        if (!once || msg.state?.phase !== "prepared") return;
        once = false;
        if (kind === "pending")
          h.session.value.pendingSubmissions = [{ requestId: "manual" }];
        if (kind === "inbox")
          inbox.value["next-turn"] = [{ source: { rpcId: "manual" } }];
        if (kind === "context")
          inbox.value["next-step"] = [{ source: { kind: "time-context" } }];
        if (kind === "running") h.session.value.running = true;
        if (kind === "awaitingFirstTurn") h.session.value.awaitingFirstTurn = true;
        if (kind === "finished") {
          h.push("turn/start", { turn: 99 });
          h.push("user/message", { source: { kind: "user", rpcId: "manual" } });
          h.push("turn/end", { turn: 99, reason: { kind: "completed" } });
        }
      });
      const q = createQueue(h.sessions, store);
      const done = q.start(
        "s",
        {
          name: "ordered",
          rows: [
            { text: "first", repeat: 1 },
            { text: "second", repeat: 1 },
          ],
        },
        [0],
      );
      await tick();
      assert.equal(abandoned, 1);
      assert.equal(h.requests.length, 0);
      assert.equal(q.get("s").reason, "외부 입력 확인");
      const cause =
        kind === "finished"
          ? "cursor"
          : kind === "running" || kind === "awaitingFirstTurn"
            ? "busy"
            : "pending";
      assert.equal(q.get("s").cause, cause);
      const saved = await store.read("s");
      assert.equal(saved.state.cause, cause);
      assert.equal(saved.state.current, undefined);
      assert.equal(saved.state.requestId, undefined);
      assert.deepEqual(
        saved.state.pending.map((x) => [x.text, x.review]),
        [
          ["first", true],
          ["second", false],
        ],
      );
      if (kind !== "finished") {
        q.resume("s");
        await tick();
        assert.equal(h.requests.length, 0);
      }
      h.session.value.pendingSubmissions = [];
      inbox.value["next-turn"] = [];
      inbox.value["next-step"] = [];
      h.session.value.running = false;
      h.session.value.awaitingFirstTurn = false;
      h.session.notify();
      await tick();
      assert.equal(h.requests.length, 0);
      if (kind === "pending") {
        q.dispose();
        await done;
        db.reopen();
        const next = createQueue(h.sessions, db.store());
        const record = await next.inspect("s");
        assert.equal(record.result, "ready");
        const resumed = next.recover("s", record);
        await tick();
        assert.equal(h.requests.length, 0);
        next.resume("s");
        await tick();
        assert.deepEqual(
          h.requests.map((x) => x.text),
          ["first"],
        );
        next.stop("s");
        await resumed;
      } else {
        q.resume("s");
        await tick();
        assert.deepEqual(
          h.requests.map((x) => x.text),
          ["first"],
        );
        q.stop("s");
        await done;
      }
    },
  );
}

for (const verdict of ["found", "none", "missing"]) {
  test(
    "recovery isolates the conditional result before a later manual turn: " +
      verdict,
    async (t) => {
      const db = setup(t),
        h = host();
      db.history("enable");
      const q = createQueue(h.sessions, db.store());
      const run = q.start("s", {
        name: "audit",
        rows: [{ text: "check", repeat: 5, earlyStop: true }],
      });
      await finishMock(h, '{"pq_result":"none"}');
      h.begin();
      q.dispose();
      await run;
      db.reopen();
      function answer(turn, result) {
        h.push("assistant/message", {
          turn,
          message: {
            role: "assistant",
            content: [
              { type: "text", text: JSON.stringify({ pq_result: result }) },
            ],
          },
        });
      }
      if (verdict !== "missing") answer(2, verdict);
      h.end();
      h.push("turn/start", { turn: 3 });
      h.push("user/message", { source: { kind: "user", rpcId: "manual" } });
      answer(3, verdict === "found" ? "none" : "found");
      h.push("turn/end", { turn: 3, reason: { kind: "completed" } });
      const next = createQueue(h.sessions, db.store());
      const record = await next.inspect("s");
      if (verdict === "missing") {
        assert.equal(record.result, "unknown");
        return;
      }
      assert.equal(record.result, "completed");
      assert.equal(record.verdict, verdict);
      assert.equal(record.none, false);
      const resumed = next.recover("s", record, "done");
      await tick();
      assert.equal(next.get("s").completed, 2);
      assert.equal(next.get("s").pending.length, 3);
      assert.equal(next.get("s").autoSkipped, 0);
      assert.equal(h.requests.length, 2);
      next.stop("s");
      await resumed;
      assert.equal(db.history().items[0].steps[1].kind, verdict);
    },
  );
}

test("a manual turn before the receipt does not label a valid model result invalid", async (t) => {
  const db = setup(t),
    h = host();
  db.history("enable");
  let accept;
  h.session.prompt = ([part], mode, signal, rpcId) =>
    new Promise((resolve) => {
      h.requests.push({ text: part.text, rpcId });
      accept = resolve;
    });
  const q = createQueue(h.sessions, db.store());
  const run = q.start("s", {
    name: "audit",
    rows: [{ text: "check", repeat: 3, earlyStop: true }],
  });
  await finishMock(h, '{"pq_result":"found"}');
  h.push("turn/start", { turn: 2 });
  accept({ ok: true });
  await tick();
  assert.equal(q.get("s").reason, "외부 입력 확인");
  assert.equal(q.get("s").cause, "followed");
  assert.equal(h.requests.length, 1);
  q.stop("s");
  await run;
  assert.equal(db.history().items[0].steps[0].kind, "found");
});

for (const reason of [undefined, null, false, 0, ""])
  test(
    "rejected prompt is not a completed turn: " + String(reason),
    async (t) => {
      const db = setup(t),
        h = host();
      db.history("enable");
      const q = createQueue(h.sessions, db.store());
      let calls = 0;
      h.session.prompt = () => {
        calls++;
        return Promise.reject(reason);
      };
      const result = await q.start("s", preset);
      assert.equal(calls, 1);
      assert.equal(result.completed, 0);
      assert.match(result.status, /메시지 전송 실패/);
      assert.equal((await q.inspect("s")).result, "unknown");
      assert.equal(db.history().items[0].unfinished, 2);
    },
  );
test("synchronous null throw and failed clear without a reason stay failures", async (t) => {
  const db = setup(t),
    h = host();
  h.session.prompt = () => {
    throw null;
  };
  const q = createQueue(h.sessions, db.store());
  const result = await q.start("s", preset);
  assert.equal(result.completed, 0);
  assert.match(result.status, /메시지 전송 실패/);
  const normal = host("other");
  const store = db.store();
  const failing = createQueue(normal.sessions, {
    ...store,
    async acquire(...args) {
      const handle = await store.acquire(...args);
      return {
        ...handle,
        write: (action, ...rest) =>
          action === "clear" ? Promise.reject() : handle.write(action, ...rest),
      };
    },
  });
  const done = failing.start("other", {
    name: "one",
    rows: [{ text: "step", repeat: 1 }],
  });
  await finishMock(normal);
  assert.match((await done).status, /저장 실패/);
  assert.ok((await store.read("other")).state);
});

for (const terminal of ["stop", "error", "complete"])
  test(
    "cleanup failure still releases the session lock on " + terminal,
    async (t) => {
      const db = setup(t),
        h = host(),
        store = db.store();
      const original = h.sessions.retain;
      const attempts = [];
      h.sessions.retain = () => {
        const ref = original();
        return {
          ready: ref.ready.then((binding) => {
            for (const [name, source] of [
              ["session", binding.session],
              ["events", binding.eventSource],
              ["inbox", binding.session.projections.faceOf("inbox")],
            ]) {
              const subscribe = source.subscribe;
              source.subscribe = (listener) => {
                const off = subscribe(listener);
                return () => {
                  attempts.push(name);
                  off();
                  if (name === "session") throw Error("subscription fault");
                };
              };
            }
            return binding;
          }),
          release() {
            attempts.push("release");
            throw Error("release fault");
          },
        };
      };
      if (terminal === "error") h.session.prompt = async () => ({ ok: false });
      const q = createQueue(h.sessions, store);
      const done = q.start("s", {
        name: "one",
        rows: [{ text: "step", repeat: 1 }],
      });
      if (terminal === "stop") {
        await tick();
        q.stop("s");
      }
      if (terminal === "complete") await finishMock(h);
      const result = await done;
      assert.equal(result.active, false);
      assert.deepEqual(attempts, ["session", "events", "inbox", "release"]);
      assert.match(result.notice, /subscription fault.*release fault/);
      assert.match(
        result.status,
        terminal === "error"
          ? /메시지 전송 실패/
          : terminal === "stop"
            ? /중단됨/
            : /^완료$/,
      );
      const saved = await store.read("s");
      assert.equal(!!saved.state, terminal === "error");
      const next = await store.acquire(
        "s",
        saved.state ? saved : null,
        saved.state ? "recover" : "start",
        saved.state ?? state,
      );
      next.release();
    },
  );

for (const action of ["clear", "discard"])
  test("lost terminal receipt is reconciled once: " + action, async (t) => {
    const db = setup(t),
      h = host(),
      seen = [];
    db.history("enable");
    const store = db.store((msg) => {
      seen.push(msg.action);
      if (msg.action === action) throw Error("receipt lost");
    });
    const queue = createQueue(h.sessions, store);
    const done = queue.start("s", {
      name: "once",
      rows: [{ text: "ok", repeat: 1 }],
    });
    if (action === "clear") {
      await finishMock(h);
      assert.equal((await done).status, "완료");
    } else {
      await tick();
      queue.dispose();
      await done;
      const record = await queue.inspect("s");
      await queue.discard("s", record);
    }
    assert.deepEqual(seen.slice(-2), [action, "read"]);
    assert.equal(seen.filter((a) => a === action).length, 1);
    assert.equal(h.requests.length, 1);
    assert.equal((await store.read("s")).state, null);
    assert.deepEqual(
      db.history().items.map((x) => x.end),
      [action === "clear" ? "finished" : "discarded"],
    );
  });

test("lost terminal receipt remains an error for stale, missing or conflicting readback", async () => {
  for (const patch of [
    { revision: 1 },
    { generation: 2 },
    { state: {} },
    { state: undefined },
    null,
  ]) {
    const actions = [];
    const store = recoveryStore(
      async (msg) => {
        actions.push(msg.action);
        if (msg.action === "start") return { generation: 1, revision: 1 };
        if (msg.action === "clear") throw Error("lost clear");
        if (actions.length === 1)
          return { generation: 0, revision: 0, state: null };
        if (!patch) throw Error("read unavailable");
        return { generation: 1, revision: 2, state: null, ...patch };
      },
      { request: async (k, o, callback) => callback({}) },
    );
    const handle = await store.acquire("s", null, "start", state);
    try {
      await assert.rejects(handle.write("clear"), /lost clear/);
    } finally {
      handle.release();
    }
    assert.deepEqual(actions, ["read", "start", "clear", "read"]);
  }
});

for (const mode of ["ended", "running", "stop", "dispose"])
  test("lost cancel reply: " + mode, async (t) => {
    const db = setup(t),
      h = host(),
      store = db.store(),
      q = createQueue(h.sessions, store);
    const done = q.start("s", preset);
    await tick();
    h.begin();
    await tick();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let late,
      calls = 0,
      settled = false;
    h.session.cancel = () => {
      calls++;
      if (mode === "ended") {
        h.push("turn/end", { turn: 1, reason: { kind: "aborted" } });
        h.session.value.running = false;
      }
      return new Promise((resolve) => {
        late = resolve;
      });
    };
    const cancel = q.cancel("s").then(() => {
      settled = true;
    });
    await tick();
    assert.equal(settled, false);
    if (mode === "stop" || mode === "dispose") q[mode]("s");
    else t.mock.timers.tick(15000);
    await tick();
    assert.equal(settled, true);
    await cancel;
    if (mode === "running") {
      assert.equal(q.get("s").reason, "일시정지");
      assert.equal((await store.read("s")).state.reason, "일시정지");
      assert.match(q.get("s").notice, /시간 초과/);
      h.end();
      await tick();
      assert.equal(q.get("s").active, true);
      q.dispose();
      await tick();
    }
    assert.equal(q.get("s").active, false);
    const result = await done;
    if (mode === "ended") assert.match(result.notice, /시간 초과/);
    const before = await store.read("s");
    assert.equal(!!before.state, mode !== "stop");
    late({ ok: true });
    await tick();
    assert.deepEqual(await store.read("s"), before);
    assert.equal(h.requests.length, 1);
    assert.equal(calls, 1);
    const handle = await store.acquire(
      "s",
      before.state ? before : null,
      before.state ? "recover" : "start",
      before.state ?? state,
    );
    handle.release();
  });

for (const phase of ["before", "after"])
  test(
    "secondary summary write failure preserves DSH error and recovery: " +
      phase,
    async (t) => {
      const db = setup(t),
        h = host();
      db.history("enable");
      let summaries = 0,
        prompts = 0;
      const store = db.store((msg) => {
        if (msg.action === "failed" && phase === "after") {
          summaries++;
          throw Error("summary response lost");
        }
      });
      const q = createQueue(h.sessions, {
        ...store,
        async acquire(...args) {
          const handle = await store.acquire(...args);
          if (phase === "before")
            return {
              ...handle,
              failed: async () => {
                summaries++;
                throw Error("summary offline");
              },
            };
          return handle;
        },
      });
      h.session.prompt = async () => {
        prompts++;
        throw Error("DSH unavailable");
      };
      const result = await q.start("s", preset);
      assert.equal(prompts, 1);
      assert.equal(summaries, 1);
      assert.equal(result.completed, 0);
      assert.match(
        result.status,
        /DSH unavailable.*실패 요약 저장 확인 불가.*PQ를 다시 열어/,
      );
      assert.match(
        result.status,
        phase === "before" ? /summary offline/ : /summary response lost/,
      );
      assert.equal(db.history().items.length, phase === "before" ? 0 : 1);
      const record = await q.inspect("s");
      assert.equal(record.result, "unknown");
      assert.equal(record.state.pending.length, 1);
      const handle = await store.acquire("s", record, "recover", record.state);
      handle.release();
    },
  );

for (const lost of [false, true]) {
  test(
    "completion receipt " +
      (lost ? "lost" : "delayed") +
      " after commit gates the next submission",
    async (t) => {
      const db = setup(t),
        h = host();
      let release = () => {};
      const barrier = new Promise((resolve) => {
        release = () => resolve(undefined);
      });
      let writes = 0;
      /** @param {{action:string,state?:{completed?:number}}} msg */
      async function afterCommit(msg) {
        if (msg.action !== "save" || msg.state?.completed !== 1) return;
        writes++;
        await barrier;
        if (lost) throw Error("completion receipt lost");
      }
      const q = createQueue(h.sessions, db.store(afterCommit));
      const run = q.start("s", {
        name: "ordered",
        rows: [
          { text: "first", repeat: 1 },
          { text: "second", repeat: 1 },
        ],
      });
      await finishMock(h);
      assert.equal(writes, 1);
      const committed = await db.store().read("s");
      assert.equal(committed.state.completed, 1);
      assert.equal(committed.state.current, undefined);
      assert.equal(committed.state.pending.length, 1);
      assert.equal(committed.state.pending[0].text, "second");
      assert.equal(h.requests.length, 1);
      assert.equal(h.requests[0].text, "first");
      assert.equal(q.get("s").active, true);
      release();
      let done = run;
      if (lost) {
        const result = await run;
        assert.match(result.status, /응답이 유실/);
        assert.equal(h.requests.length, 1);
        db.reopen();
        assert.deepEqual(await db.store().read("s"), committed);
        const next = createQueue(h.sessions, db.store());
        const record = await next.inspect("s");
        assert.equal(record.result, "ready");
        const admission = await next.admitRecovery("s", record, "done");
        done = admission.done;
        assert.equal(h.requests.length, 1);
        next.resume("s");
      }
      await tick();
      assert.equal(h.requests.length, 2);
      assert.equal(h.requests[1].text, "second");
      assert.notEqual(h.requests[0].rpcId, h.requests[1].rpcId);
      await finishMock(h);
      const result = await done;
      assert.equal(result.status, "완료");
      assert.equal(result.completed, 2);
      assert.equal(result.skipped, 0);
      assert.equal(h.requests.length, 2);
      assert.equal(writes, 1);
      assert.equal((await db.store().read("s")).state, null);
    },
  );
}

for (const prior of ["single", "pair"]) {
  test(
    "repeat group boundary survives restart after " +
      prior +
      " qualifying result(s)",
    async (t) => {
      const db = setup(t),
        h = host();
      const audit = {
        id: "audit",
        name: "Audit",
        rows: [{ rowId: "row", ref: "shared", repeat: 3, earlyStop: true }],
      };
      const tail = {
        id: "tail",
        name: "Tail",
        rows: [{ rowId: "end", text: "finish", repeat: 1 }],
      };
      const plan = resolvePreset(
        {
          name: "double",
          parts: ["audit", "audit", "tail"],
          partIds: ["a", "b", "c"],
        },
        new Map([["shared", { title: "shared", text: "check" }]]),
        new Map([audit, tail].map((list) => [list.id, list])),
      );
      const none = '{"pq_result":"none"}';
      const found = '{"pq_result":"found"}';
      const q = createQueue(h.sessions, db.store());
      const run = q.start("s", plan);
      if (prior === "single") {
        await finishMock(h, found);
        await finishMock(h, found);
      } else await finishMock(h, none);
      const firstCount = prior === "single" ? 3 : 2;
      const firstOmitted = 3 - firstCount;
      q.pause("s");
      await finishMock(h, none);
      assert.equal(h.requests.length, firstCount);
      assert.equal(q.get("s").autoSkipped, firstOmitted);
      q.dispose();
      await run;
      db.reopen();
      const next = createQueue(h.sessions, db.store());
      const record = await next.inspect("s");
      assert.equal(record.result, "ready");
      assert.equal(record.state.pending.length, 4);
      assert.equal(record.state.pending[0].origin.part, 2);
      const { done } = await next.admitRecovery("s", record, "done");
      assert.equal(h.requests.length, firstCount);
      next.resume("s");
      await tick();
      for (const iteration of [1, 2]) {
        const current = next.get("s").current;
        assert.deepEqual(current.origin, { part: 2, row: 1, iteration });
        assert.equal(next.get("s").autoSkipped, firstOmitted);
        assert.equal(h.requests.length, firstCount + iteration);
        assert.equal(h.requests.at(-1).text, h.requests[0].text);
        await finishMock(h, none);
      }
      assert.equal(next.get("s").current.origin.part, 3);
      assert.equal(h.requests.at(-1).text, "finish");
      await finishMock(h);
      const result = await done;
      assert.equal(result.status, "완료");
      assert.equal(result.total, 7);
      assert.equal(result.autoSkipped, firstOmitted + 1);
      assert.equal(result.skipped, result.autoSkipped);
      assert.equal(result.completed, firstCount + 3);
      assert.equal(h.requests.length, result.completed);
      assert.equal(await next.inspect("s"), null);
    },
  );
}

test("inspection reports only observed recovery evidence, with no actions for busy or owned sessions", async () => {
  const saved = {
    ...state,
    after: -1,
    requestId: "req",
    phase: "accepted",
    current: { key: 2, text: "sent", review: false },
    total: 2,
  };
  const store = { read: async () => ({ state: saved }) };
  async function check(evidence, setup = () => {}, record = saved) {
    const h = host();
    setup(h);
    const result = await inspect(
      h.sessions,
      { read: async () => ({ state: record }) },
      "s",
    );
    assert.equal(result.result, "unknown");
    assert.equal(result.evidence, evidence);
    assert.equal(h.requests.length, 0);
    assert.deepEqual(
      recoveryPreview(result).map((x) => x.decision),
      ["done", "skip"],
    );
  }
  function matched(h) {
    h.push("turn/start", { turn: 1 });
    h.push("user/message", { source: { kind: "user", rpcId: "req" } });
  }
  await check("unmatched");
  await check("unfinished", matched);
  await check("partial", (h) => (h.session.value.historyWasPartial = true));
  await check("load", (h) => (h.session.value.historyLoadStatus = "error"));
  await check("closed", (h) => (h.session.value.openState = "closed"));
  await check("conflict", (h) =>
    h.push("user/message", { source: { rpcId: "other" } }),
  );
  await check("interrupted", (h) => {
    matched(h);
    h.push("turn/end", { turn: 1, reason: { kind: "cancelled" } });
  });
  await check(
    "missingFinal",
    (h) => {
      matched(h);
      h.push("turn/end", { turn: 1, reason: { kind: "completed" } });
    },
    { ...saved, current: { ...saved.current, group: 1 } },
  );
  const h = host();
  h.session.value.running = true;
  for (const owned of [true, false]) {
    const record = await inspect(
      h.sessions,
      { ...store, held: async () => owned },
      "s",
    );
    assert.equal(record.result, owned ? "owned" : "busy");
    assert.deepEqual(recoveryPreview(record), []);
  }
});

for (const decision of ["done", "skip"])
  test(
    "accepted input lost before completion: projected " +
      decision +
      " matches admission without replay",
    async (t) => {
      const db = setup(t),
        h = host();
      const original = createQueue(h.sessions, db.store());
      const run = original.start(
        "s",
        {
          name: "Walk",
          rows: [
            { text: "First", repeat: 1 },
            { text: "Park {{input.place}}", repeat: 1 },
          ],
        },
        [0],
      );
      await tick();
      original.dispose();
      await run;
      db.reopen();
      const restored = createQueue(h.sessions, db.store());
      const record = await restored.inspect("s");
      assert.equal(record.state.phase, "accepted");
      assert.equal(record.evidence, "unmatched");
      const before = structuredClone(record);
      const choices = recoveryPreview(record);
      assert.deepEqual(record, before);
      assert.deepEqual(
        choices.map(({ state }) => [
          state.completed,
          state.skipped,
          state.reason,
        ]),
        [
          [1, 0, "검토 대기"],
          [0, 1, "검토 대기"],
        ],
      );
      const projected = choices.find((x) => x.decision === decision).state;
      assert.deepEqual(await restored.inspect("s"), before);
      assert.equal(h.requests.length, 1);
      const { done } = await restored.admitRecovery("s", record, decision);
      const actual = restored.get("s");
      for (const field of ["completed", "skipped", "reason", "pending"])
        assert.deepEqual(actual[field], projected[field]);
      assert.equal(h.requests.length, 1);
      restored.resume("s");
      await tick();
      assert.deepEqual(
        h.requests.map((r) => r.text),
        ["First", "Park {{input.place}}"],
      );
      h.begin();
      h.end();
      await done;
      assert.equal(h.requests.length, 2);
    },
  );

test("a delayed receipt in the previous window cannot change a recovered checkpoint", async (t) => {
  const db = setup(t),
    h = host();
  const send = h.session.prompt;
  let acknowledge;
  h.session.prompt = async (...args) => {
    await send(...args);
    return new Promise((resolve) => {
      acknowledge = resolve;
    });
  };
  const old = createQueue(h.sessions, db.store());
  const first = old.start("s", preset);
  await tick();
  const fresh = createQueue(
    h.sessions,
    db.store(undefined, { request: async (key, options, fn) => fn({}) }),
  );
  const record = await fresh.inspect("s");
  assert.equal(record.state.phase, "prepared");
  const { done } = await fresh.admitRecovery("s", record, "skip");
  const checkpoint = await db.store().read("s");
  acknowledge({ ok: true });
  await tick();
  await first;
  assert.equal(h.requests.length, 1);
  assert.deepEqual(await db.store().read("s"), checkpoint);
  assert.equal(fresh.get("s").pending[0].key, record.state.pending[0].key);
  fresh.stop("s");
  await done;
});

for (const [name, locks] of [
  ["unavailable", null],
  ["no request", {}],
  ["held elsewhere", { request: async (key, opts, cb) => cb(null) }],
]) {
  test("no prompt without exclusive ownership: " + name, async () => {
    const h = host();
    const store = recoveryStore(
      () => assert.fail("no profile write without lock"),
      locks,
    );
    const result = await createQueue(h.sessions, store).start("s", preset);
    assert.match(result.status, /소유권|다른 창/);
    assert.equal(h.requests.length, 0);
  });
}

test("no prompt when ownership acquisition returns no handle", async () => {
  const h = host();
  const result = await createQueue(h.sessions, {
    acquire: async () => null,
  }).start("s", preset);
  assert.match(result.status, /소유권/);
  assert.equal(h.requests.length, 0);
});

test("loss of cancellation during checkpoint write abandons the reservation", async () => {
  const h = host();
  let abandoned = 0,
    released = 0;
  h.session.beginSubmission = () => ({
    requestId: "queued",
    abandon() {
      abandoned++;
    },
  });
  const result = await createQueue(h.sessions, {
    acquire: async () => ({
      async write() {
        delete h.session.cancel;
      },
      release() {
        released++;
      },
    }),
  }).start("s", preset);
  assert.match(result.status, /취소 계약/);
  assert.equal(h.requests.length, 0);
  assert.equal(abandoned, 1);
  assert.equal(released, 1);
});

test("normal final completion retires a pending cancel without saving after clear", async (t) => {
  const db = setup(t),
    h = host();
  /** @type {string[]} */
  const actions = [];
  db.history("enable");
  const store = db.store();
  const q = createQueue(h.sessions, {
    ...store,
    /** @param {Parameters<typeof store.acquire>} args */
    async acquire(...args) {
      const handle = await store.acquire(...args);
      return {
        ...handle,
        /** @param {Parameters<typeof handle.write>} params */
        write(...params) {
          actions.push(params[0]);
          return handle.write(...params);
        },
      };
    },
  });
  const reply = Promise.withResolvers();
  const called = Promise.withResolvers();
  Object.assign(h.session, {
    cancel() {
      called.resolve(undefined);
      return reply.promise;
    },
  });
  const done = q.start("s", {
    name: "Walk",
    rows: [{ text: "Choose a park", repeat: 1 }],
  });
  await tick();
  h.begin();
  const cancel = q.cancel("s");
  await called.promise;
  h.end();
  const result = await done;
  assert.equal(result.completed, 1);
  assert.equal(actions.at(-1), "clear");
  const finalized = [...actions];
  reply.resolve({ ok: false });
  await cancel;
  await tick();
  assert.deepEqual(actions, finalized);
  const history = db.history();
  assert.ok("items" in history && Array.isArray(history.items));
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0].end, "finished");
  assert.equal((await store.read("s")).state, null);
});

test("a reviewed turn completed before cancel rejection keeps its approval across restart", async (t) => {
  const db = setup(t),
    h = host(),
    store = db.store(),
    q = createQueue(h.sessions, store);
  const reply = Promise.withResolvers();
  const called = Promise.withResolvers();
  Object.assign(h.session, {
    cancel() {
      called.resolve(undefined);
      return reply.promise;
    },
  });
  const done = q.start("s", {
    name: "Walk",
    rows: [{ text: "Plan a walk", repeat: 2, reviews: { 1: "Check route" } }],
  });
  await tick();
  h.begin();
  const cancel = q.cancel("s");
  await called.promise;
  h.end();
  await tick();
  q.resume("s");
  await tick();
  assert.equal(h.requests.length, 1);
  reply.resolve({ ok: false });
  await cancel;
  await tick();
  const paused = q.get("s");
  q.dispose();
  await done;
  assert.equal(paused.reason, "검토 대기");
  assert.equal(paused.waitingReview, "Check route");
  db.reopen();
  const next = createQueue(h.sessions, db.store());
  const record = await next.inspect("s");
  assert.equal(record.state.reason, "검토 대기");
  assert.equal(record.state.waitingReview, "Check route");
  const restored = next.recover("s", record);
  await tick();
  assert.equal(next.get("s").reason, "검토 대기");
  assert.equal(h.requests.length, 1);
  next.resume("s");
  await tick();
  assert.equal(h.requests.length, 2);
  h.begin();
  h.end();
  await restored;
});

for (const mode of ["timeout", "stop"]) {
  test(
    "recovery connection " +
      mode +
      " releases once and ignores late readiness before retry",
    async (t) => {
      const db = setup(t),
        h = host(),
        store = db.store();
      const record = await interrupted(db, h);
      const before = await store.read("s");
      const ready = Promise.withResolvers();
      const retained = h.sessions.retain();
      let releases = 0,
        attempts = 0;
      const q = createQueue(
        {
          retain() {
            if (attempts++ === 0)
              return {
                ready: ready.promise,
                release() {
                  releases++;
                },
              };
            return h.sessions.retain();
          },
        },
        store,
      );
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const rejected = assert.rejects(
        q.admitRecovery("s", record, "done"),
        mode === "timeout" ? /세션 연결 시간이 초과/ : /중단됨/,
      );
      t.mock.timers.tick(14999);
      await tick();
      assert.equal(q.get("s").active, true);
      assert.equal(releases, 0);
      if (mode === "timeout") t.mock.timers.tick(1);
      else q.stop("s");
      await tick();
      assert.equal(q.get("s").active, false);
      await rejected;
      assert.equal(releases, 1);
      assert.deepEqual(await store.read("s"), before);
      ready.resolve(await retained.ready);
      t.mock.timers.tick(15000);
      await tick();
      assert.equal(releases, 1);
      assert.equal(h.requests.length, 1);
      assert.deepEqual(await store.read("s"), before);
      const { done } = await q.admitRecovery("s", record, "done");
      assert.equal(q.get("s").reason, "검토 대기");
      assert.equal(h.requests.length, 1);
      q.resume("s");
      await tick();
      assert.equal(h.requests.length, 2);
      h.begin();
      h.end();
      await done;
      assert.equal(q.get("s").completed, 2);
      assert.equal((await store.read("s")).state, null);
    },
  );
}

for (const blocker of [
  "running",
  "awaitingFirstTurn",
  "pendingSubmissions",
  "next-turn",
  "next-step",
]) {
  test("live admission and recovery both wait for " + blocker, async () => {
    const h = host();
    const saved = {
      ...state,
      after: -1,
      requestId: "req",
      phase: "accepted",
      current: { key: 2, text: "sent", review: false },
      total: 2,
    };
    const store = { read: async () => ({ state: saved }) };
    if (blocker === "next-turn" || blocker === "next-step") {
      h.inbox.value[blocker] = [{ source: { rpcId: "other" } }];
    } else if (blocker === "pendingSubmissions") {
      h.session.value.pendingSubmissions = [{ requestId: "other" }];
    } else h.session.value[blocker] = true;
    const record = await inspect(h.sessions, store, "s");
    assert.equal(record.result, "busy");
    assert.deepEqual(recoveryPreview(record), []);
    const queue = createQueue(h.sessions, undefined);
    const done = queue.start("s", preset, undefined, undefined);
    await tick();
    const stopped = queue.get("s");
    queue.stop("s");
    await done;
    assert.equal(h.requests.length, 0);
    assert.equal(stopped.active, false);
    assert.match(
      stopped.status,
      blocker === "running" || blocker === "awaitingFirstTurn"
        ? /현재 턴이 끝난 뒤/
        : /다른 대기 메시지/,
    );
  });
}

test("live batch checkpoints survive restart at 100 pending plus a current turn", async (t) => {
  const db = setup(t),
    h = host(),
    q = createQueue(h.sessions, db.store());
  db.history("enable");
  const run = q.start("s", preset, [0]);
  await tick();
  assert.equal(
    q.append("s", { name: "saved", rows: [{ text: "after", repeat: 99 }] }),
    true,
  );
  assert.equal(q.get("s").free, 0);
  assert.equal(q.append("s", preset), false);
  await tick();
  const live = (await db.store().read("s")).state;
  assert.equal(live.total, 101);
  assert.equal(live.pending.length, 100);
  assert.equal(live.pending.at(-1).batchName, "saved");
  h.begin();
  h.end();
  await tick();
  q.dispose();
  await run;
  db.reopen();
  const next = createQueue(h.sessions, db.store());
  const record = await next.inspect("s");
  assert.equal(record.state.pending.length, 100);
  assert.equal(record.state.completed, 1);
  const done = next.recover("s", record);
  await tick();
  assert.equal(next.get("s").reason, "검토 대기");
  assert.equal(next.append("s", preset), false);
  assert.equal(
    next.change("s", record.state.pending[1].key, "removeBatch"),
    true,
  );
  assert.equal(next.append("s", preset), true);
  next.resume("s");
  await tick();
  for (let i = 0; i < 3; i++) {
    h.begin();
    h.end();
    await tick();
  }
  const result = await done;
  assert.equal(result.completed, 4);
  assert.equal(result.skipped, 99);
  assert.equal(db.history().items[0].total, 103);
  assert.equal(await next.inspect("s"), null);
});

test("recovery matches a completed PTC turn without treating system context as a new request", async () => {
  const h = host();
  const saved = {
    ...state,
    after: -1,
    requestId: "req",
    phase: "running",
    current: { key: 2, text: "sent", review: false },
    total: 2,
  };
  const store = { read: async () => ({ state: saved }) };
  h.push("turn/start", { turn: 1 });
  h.push("user/message", { source: { kind: "user", rpcId: "req" } });
  h.push("user/message", { source: { kind: "ptc-mode" } });
  h.push("user/message", {
    source: { kind: "agent-instructions", form: "instructions" },
  });
  assert.equal((await inspect(h.sessions, store, "s")).result, "unknown");
  h.push("turn/end", { turn: 1, reason: { kind: "completed" } });
  assert.equal((await inspect(h.sessions, store, "s")).result, "completed");
  assert.equal(h.requests.length, 0);
});

test("14 PTC turns advance once each without manual recovery, including context after tool use", async (t) => {
  const db = setup(t),
    h = host(),
    q = createQueue(h.sessions, db.store());
  const rows = Array.from({ length: 14 }, (_, i) => ({
    text: "step " + (i + 1),
    repeat: 1,
  }));
  const run = q.start("s", { name: "sequence", rows });
  await tick();
  for (const [i, row] of rows.entries()) {
    assert.equal(h.requests.length, i + 1);
    assert.equal(h.requests[i].text, row.text);
    h.begin();
    h.push("user/message", { source: { kind: "ptc-mode" } });
    h.push("step/start", { turn: i + 1 });
    h.push("tool/result", { turn: i + 1 });
    const source = { kind: "chatgpt-connect-advisor", form: "instructions" };
    h.inbox.value["next-step"].push({ source });
    h.inbox.notify();
    h.inbox.value["next-step"].pop();
    h.inbox.notify();
    h.push("user/message", { source });
    h.push("user/message", {
      source: { kind: "agent-instructions", form: "instructions" },
    });
    await tick();
    assert.equal(h.requests.length, i + 1);
    h.end();
    await tick();
  }
  assert.equal((await run).completed, 14);
  assert.equal(new Set(h.requests.map((r) => r.rpcId)).size, 14);
  assert.equal(await q.inspect("s"), null);
});

test("handoff after confirmation flushes the checkpoint and never resends the uncertain request", async (t) => {
  const db = setup(t),
    h = host();
  const store = db.store();
  const saved = {
    ...state,
    total: 2,
    current: { key: 2, text: "already sent", review: false },
    requestId: "old",
    after: -1,
    phase: "running",
  };
  const original = await store.acquire("s", null, "start", saved);
  original.release();
  const captured = [];
  const queue = createQueue(h.sessions, {
    ...store,
    async acquire(...args) {
      const handle = await store.acquire(...args);
      return {
        ...handle,
        async transfer(count) {
          const { state: latest } = await store.read("s");
          assert.equal(latest.current, undefined);
          assert.equal(latest.completed, 1);
          captured.push(...latest.pending.map((x) => x.text));
          await handle.write("clear");
          return { added: count };
        },
      };
    },
  });
  const record = await queue.inspect("s");
  assert.equal(record.result, "unknown");
  const { done } = await queue.admitRecovery("s", record, "done");
  const moving = queue.transfer("s");
  assert.throws(() => queue.transfer("s"));
  await moving;
  assert.equal((await done).cancelled, 0);
  assert.deepEqual(captured, ["one"]);
  assert.equal(h.requests.length, 0);
  assert.equal(await queue.inspect("s"), null);
});

test("native handoff cannot bypass a review or conditional repeat", async (t) => {
  const { canTransfer } = await import("../src/wire.js");
  const saved = { ...state, reason: "외부 입력 확인" };
  assert.equal(canTransfer(saved), true);
  for (const update of [
    { reason: "검토 대기" },
    { reason: "" },
    { current: { text: "running" } },
    { pending: [] },
    { pending: [{ ...state.pending[0], review: true }] },
    { pending: [{ ...state.pending[0], group: 1 }] },
  ])
    assert.equal(canTransfer({ ...saved, ...update }), false);
});

test("live external hold moves only untouched pending items after the session goes idle", async (t) => {
  const db = setup(t),
    h = host(),
    store = db.store(),
    moved = [];
  const queue = createQueue(h.sessions, {
    ...store,
    async acquire(...args) {
      const handle = await store.acquire(...args);
      return {
        ...handle,
        async transfer(count) {
          const { state: saved } = await store.read("s");
          assert.equal(saved.current, undefined);
          assert.equal(saved.completed, 1);
          moved.push(...saved.pending.map((x) => x.text));
          await handle.write("clear");
          return { added: count };
        },
      };
    },
  });
  const done = queue.start("s", {
    name: "list",
    rows: ["a", "b", "c"].map((text) => ({ text, repeat: 1 })),
  });
  await tick();
  h.begin();
  h.inbox.value["next-turn"].push({
    source: { kind: "user", rpcId: "manual" },
  });
  h.inbox.notify();
  h.end();
  await tick();
  assert.throws(() => queue.transfer("s"));
  h.inbox.value["next-turn"] = [];
  h.inbox.notify();
  await tick();
  await queue.transfer("s");
  assert.equal((await done).transferred, 2);
  assert.deepEqual(moved, ["b", "c"]);
  assert.equal(h.requests.length, 1);
  assert.equal(await queue.inspect("s"), null);
});

test("metadata between preparation and dispatch does not require resume", async (t) => {
  const db = setup(t),
    h = host(),
    q = createQueue(
      h.sessions,
      db.store((msg) => {
        if (msg.state?.phase === "prepared") {
          h.push("session/title", {});
          h.push("user/message", {
            source: { kind: "chatgpt-connect-advisor", form: "instructions" },
          });
        }
      }),
    );
  const done = q.start("s", preset);
  for (let i = 0; i < 2; i++) {
    await tick();
    assert.equal(h.requests.length, i + 1);
    h.begin();
    h.end();
  }
  assert.equal((await done).completed, 2);
});
for (const intervention of ["none", "manual", "other", "partial", "edit"])
  test("busy after verified completion: " + intervention, async (t) => {
    const db = setup(t),
      h = host();
    let once = true;
    const q = createQueue(
      h.sessions,
      db.store((msg) => {
        if (once && msg.state?.completed === 1) {
          once = false;
          h.session.value.running = true;
        }
      }),
    );
    const done = q.start("s", preset);
    await tick();
    h.begin();
    h.end();
    await tick();
    assert.equal(q.get("s").cause, "busy");
    if (intervention === "edit") {
      q.pause("s");
      await q.flush("s");
      const saved = await db.store().read("s");
      assert.equal(saved.state.reason, "일시정지");
      assert.equal(saved.state.cause, undefined);
    }
    if (intervention === "manual") {
      h.push("turn/start", { turn: 77 });
      h.push("user/message", { source: { kind: "user", rpcId: "foreign" } });
      h.push("turn/end", { turn: 77, reason: { kind: "completed" } });
    }
    if (intervention === "other") {
      h.inbox.value["next-turn"] = [{ source: { rpcId: "other" } }];
      h.inbox.notify();
      h.inbox.value["next-turn"] = [];
    }
    if (intervention === "partial") h.session.value.historyWasPartial = true;
    h.session.value.running = false;
    h.session.notify();
    await tick();
    if (intervention === "none") {
      assert.equal(h.requests.length, 2);
      h.begin();
      h.end();
      assert.equal((await done).completed, 2);
    } else if (intervention === "edit") {
      assert.equal(h.requests.length, 1);
      const [pending] = q.get("s").pending;
      assert.ok(q.change("s", pending.key, "edit", "revised"));
      await tick();
      assert.equal(h.requests.length, 1);
      assert.ok(q.resume("s"));
      await tick();
      assert.deepEqual(h.requests.map((r) => r.text), ["same", "revised"]);
      h.begin();
      h.end();
      assert.equal((await done).completed, 2);
    } else {
      assert.equal(h.requests.length, 1);
      q.stop("s");
      await done;
    }
  });
test("history becoming partial during the second reservation blocks dispatch", async (t) => {
  const db = setup(t),
    h = host();
  const q = createQueue(
    h.sessions,
    db.store((msg) => {
      if (msg.state?.phase === "prepared" && h.requests.length === 1)
        h.session.value.historyWasPartial = true;
    }),
  );
  const done = q.start("s", preset);
  await tick();
  h.begin();
  h.end();
  await tick();
  assert.equal(q.get("s").cause, "cursor");
  assert.equal(h.requests.length, 1);
  q.stop("s");
  await done;
});

async function interruptedAuto(t, options = {}) {
  const db = setup(t),
    h = host(),
    q = createQueue(h.sessions, db.store());
  const done = q.start(
    "s",
    {
      name: "auto",
      rows: [
        { text: "first", repeat: 1 },
        { text: "next", repeat: 1 },
      ],
    },
    options.review ? [0] : [],
    undefined,
    options.enabled !== false,
  );
  await tick();
  h.begin();
  await tick();
  if (options.pause) q.pause("s");
  q.dispose();
  await done;
  return { db, h };
}
test("automatic recovery releases a stalled session and ignores late readiness", async (t) => {
  const { db, h } = await interruptedAuto(t);
  h.end();
  const store = db.store();
  const before = await store.read("s");
  const ready = Promise.withResolvers();
  let releases = 0;
  const queue = createQueue(
    {
      retain() {
        return {
          ready: ready.promise,
          release() {
            releases++;
          },
        };
      },
    },
    store,
  );
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const close = queue.watchResume("s");
  await tick();
  t.mock.timers.tick(14999);
  await tick();
  assert.equal(releases, 0);
  t.mock.timers.tick(1);
  await tick();
  assert.equal(releases, 1);
  ready.resolve(await h.sessions.retain().ready);
  await tick();
  await tick();
  assert.equal(h.requests.length, 1);
  assert.equal(queue.get("s"), undefined);
  assert.deepEqual(await store.read("s"), before);
  close();
  assert.equal(releases, 1);
});

test("a broken resume watcher cannot strand another session on dispose", async (t) => {
  const { db, h } = await interruptedAuto(t);
  const other = host("other");
  let released = 0,
    unsubscribed = 0;
  const subscribe = h.inbox.subscribe;
  h.inbox.subscribe = (fn) => {
    const off = subscribe(fn);
    return () => {
      off();
      unsubscribed++;
      throw Error("inbox cleanup fault");
    };
  };
  const queue = createQueue(
    {
      retain(id) {
        if (id === "other") return other.sessions.retain();
        return {
          ...h.sessions.retain(),
          release() {
            released++;
          },
        };
      },
    },
    db.store(),
  );
  queue.watchResume("s");
  const done = queue.start("other", {
    name: "other",
    rows: [{ text: "step", repeat: 2 }],
  });
  await tick();
  assert.equal(other.requests.length, 1);
  queue.dispose();
  assert.equal(unsubscribed, 1);
  assert.equal(released, 1);
  other.begin();
  other.end();
  await done;
  assert.equal(other.requests.length, 1);
  assert.equal((await db.store().read("other")).state.pending.length, 1);
});

for (const mode of [
  "verified",
  "withdrawn",
  "injected",
  "gap",
  "busy",
  "off",
  "manual",
  "partial",
  "cancel",
  "review",
  "followed",
  "pending",
  "missing",
  "changed",
  "ambiguous",
])
  test("reopen opt-in: " + mode, async (t) => {
    const { db, h } = await interruptedAuto(t, {
      enabled: mode !== "off",
      pause: mode === "manual",
      review: mode === "review",
    });
    if (mode === "withdrawn" || mode === "injected") {
      const external = mode === "withdrawn";
      const target = external ? "next-turn" : "next-step";
      const source = external
        ? { kind: "user", rpcId: "other" }
        : { kind: "chatgpt-connect-advisor", form: "instructions" };
      h.push("agent/inbox/spliced", {
        target,
        inserted: [{ source }],
        removedCount: 0,
      });
      h.push("agent/inbox/spliced", { target, inserted: [], removedCount: 1 });
    }
    if (mode === "cancel") {
      h.push("turn/end", { turn: 1, reason: { kind: "aborted" } });
      h.session.value.running = false;
    } else if (mode !== "busy" && mode !== "missing") h.end();
    if (mode === "gap") {
      const binding = await h.sessions.retain("s").ready;
      binding.eventSource.getSnapshot().entries.at(-1).event.seq++;
    }
    if (mode === "partial") h.session.value.historyWasPartial = true;
    if (mode === "followed") {
      h.push("turn/start", { turn: 2 });
      h.push("turn/end", { turn: 2, reason: { kind: "completed" } });
    }
    if (mode === "pending")
      h.inbox.value["next-turn"] = [
        { source: { kind: "user", rpcId: "other" } },
      ];
    if (mode === "missing") h.session.value.running = false;
    if (mode === "ambiguous")
      h.push("user/message", { source: { kind: "unknown" } });
    const next = createQueue(
      h.sessions,
      db.store((msg) => {
        if (mode === "changed" && msg.action === "recover")
          h.push("turn/start", { turn: 99 });
      }),
    );
    const close = next.watchResume("s");
    await tick();
    await tick();
    if (mode === "busy") {
      assert.equal(h.requests.length, 1);
      h.end();
      await tick();
      await tick();
    }
    if (["verified", "busy", "injected"].includes(mode)) {
      assert.deepEqual(
        h.requests.map((r) => r.text),
        ["first", "next"],
      );
      h.begin();
      h.end();
      await tick();
      assert.equal(next.get("s").completed, 2);
      assert.equal((await db.store().read("s")).state, null);
    } else {
      assert.equal(h.requests.length, 1);
      if (mode === "review") assert.equal(next.get("s").reason, "검토 대기");
      next.dispose();
      await tick();
    }
    close();
  });
test("opted-in ready checkpoint needs its original completion and only one tab wins", async (t) => {
  const { db, h } = await interruptedAuto(t);
  h.end();
  const store = db.store();
  const old = await store.read("s");
  const { requestId, after } = old.state;
  const handle = await store.acquire("s", old, "recover");
  await handle.write("save", {
    ...old.state,
    completed: 1,
    current: undefined,
    requestId: undefined,
    after: undefined,
    phase: "ready",
    anchor: { requestId, after, conditional: false },
  });
  handle.release();
  const a = createQueue(h.sessions, db.store()),
    b = createQueue(h.sessions, db.store());
  a.watchResume("s");
  b.watchResume("s");
  await tick();
  await tick();
  assert.deepEqual(
    h.requests.map((r) => r.text),
    ["first", "next"],
  );
  h.begin();
  h.end();
  await tick();
  assert.equal((await store.read("s")).state, null);
  a.dispose();
  b.dispose();
});

for (const first of ["accepted", "running"]) {
  test("one durable in-flight checkpoint, first signal " + first, async (t) => {
    const db = setup(t),
      h = host(),
      phases = [];
    const prompt = h.session.prompt;
    let acknowledge;
    h.session.prompt = async (...args) => {
      const result = await prompt(...args);
      if (first === "running")
        await new Promise((resolve) => {
          acknowledge = resolve;
        });
      return result;
    };
    const queue = createQueue(
      h.sessions,
      db.store((msg) => {
        if (msg.action === "save") phases.push(msg.state.phase);
      }),
    );
    const run = queue.start("s", preset);
    await tick();
    h.begin();
    await tick();
    acknowledge?.();
    await tick();
    assert.deepEqual(phases, ["prepared", first]);
    queue.dispose();
    await run;
    db.reopen();
    const restored = createQueue(h.sessions, db.store());
    const busy = await restored.inspect("s");
    assert.equal(busy.result, "busy");
    assert.equal(busy.state.phase, first);
    assert.equal(busy.state.requestId, h.requests[0].rpcId);
    h.end();
    assert.equal((await restored.inspect("s")).result, "completed");
    assert.equal(h.requests.length, 1);
  });
}
