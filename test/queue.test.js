import { initial, resolvePreset } from "../src/library.js";
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { defaults, expand } from "../src/presets.js";
import { createQueue } from "../src/runner.js";

function observable(value) {
  const set = new Set();
  return {
    value,
    getSnapshot: () => value,
    subscribe(fn) {
      set.add(fn);
      return () => set.delete(fn);
    },
    notify() {
      for (const f of set) f();
    },
    size: () => set.size,
  };
}
function fixture() {
  const eventSource = observable({ entries: [] });
  const inbox = observable({ "next-turn": [], "next-step": [] });
  const session = observable({
    openState: "open",
    running: false,
    pendingSubmissions: [],
  });
  const requests = [];
  let released = 0;
  session.projections = { faceOf: () => inbox };
  session.beginSubmission = () => ({ requestId: "r" + requests.length });
  session.prompt = ([part], mode, signal, id) =>
    new Promise((resolve) => requests.push({ part, mode, id, resolve }));
  const queue = createQueue({
    retain: () => ({
      ready: Promise.resolve({ sessionId: "s", session, eventSource }),
      release() {
        released++;
      },
    }),
  });
  function push(type, data) {
    const entries = eventSource.value.entries;
    entries.push({ type: "event", event: { type, data, seq: entries.length } });
    eventSource.notify();
  }
  function begin(id = requests.at(-1).id) {
    session.value.running = true;
    push("turn/start", { turn: requests.length });
    push("user/message", { source: { kind: "user", rpcId: id } });
    for (const kind of ["runtime-context", "skill-catalog", "time-context"])
      push("user/message", { source: { kind } });
  }
  function end(kind = "completed") {
    push("turn/end", { turn: requests.length, reason: { kind } });
    session.value.running = false;
    session.notify();
  }
  return {
    queue,
    requests,
    session,
    inbox,
    begin,
    end,
    verify() {
      assert.equal(released, 1);
      for (const store of [session, inbox, eventSource])
        assert.equal(store.size(), 0);
    },
  };
}

test("presets preserve order, text and constraints", () => {
  const [minor, major, audit, deep] = defaults.map(expand);
  assert.deepEqual(minor.slice(1), major.slice(1));
  assert.deepEqual(
    deep,
    audit.flatMap((text, i) => Array(i ? 2 : 5).fill(text)),
  );
  assert.match(audit[3], /어려운 표현 한 곳/);
  const text = "  **a**\n\n'git status' \\ ";
  assert.deepEqual(expand({ name: "x", rows: [{ text, repeat: 2 }] }), [
    text,
    text,
  ]);
  for (const repeat of [0, -1, 1.5, 101, Infinity])
    assert.throws(() => expand({ name: "x", rows: [{ text, repeat }] }));
});
for (const [i, count] of [6, 6, 6, 15].entries())
  test(defaults[i].name, async () => {
    const f = fixture();
    const copy = structuredClone(defaults[i]);
    const run = f.queue.start("s", copy);
    copy.rows[0].text = "edited";
    await f.queue.start("s", copy);
    for (let j = 0; j < count; j++) {
      await tick();
      assert.equal(f.requests.length, j + 1);
      const r = f.requests[j];
      assert.deepEqual(r.part, { type: "text", text: expand(defaults[i])[j] });
      assert.equal(r.mode, "queue");
      f.begin();
      if (j % 2 === 0) f.end();
      await tick();
      assert.equal(f.requests.length, j + 1);
      r.resolve({ ok: true });
      await tick();
      if (j % 2) {
        assert.equal(f.requests.length, j + 1);
        f.end();
      }
    }
    await run;
    assert.equal(f.queue.get("s").completed, count);
    f.verify();
  });
for (const reason of [
  "aborted",
  "blocked",
  "error",
  "interrupted",
  "max-tokens",
  "forked",
  "unknown",
  "foreign",
  "stop",
  "rejected",
  "external queue",
])
  test(reason, async () => {
    const f = fixture();
    const run = f.queue.start("s", defaults[0]);
    await tick();
    f.requests[0].resolve({ ok: reason !== "rejected" });
    await tick();
    if (reason === "stop") f.queue.stop("s");
    else if (reason === "external queue") {
      f.inbox.value["next-turn"].push({ source: { rpcId: "x" } });
      f.inbox.notify();
    } else if (reason !== "rejected") {
      f.begin(reason === "foreign" ? "other" : undefined);
      f.end(reason);
    }
    await run;
    assert.equal(f.requests.length, 1);
    assert.equal(f.queue.get("s").completed, 0);
    f.verify();
  });

test("approval delay, duplicate notifications and stop do not submit a second prompt", async () => {
  const f = fixture();
  const run = f.queue.start("s", defaults[3]);
  await tick();
  f.begin();
  f.requests[0].resolve({ ok: true });
  f.session.notify();
  f.session.notify();
  await tick();
  assert.equal(f.requests.length, 1);
  f.queue.stop("s");
  f.end();
  await run;
  assert.equal(f.requests.length, 1);
  f.verify();
});
test("a busy session is never interrupted", async () => {
  const f = fixture();
  f.session.value.running = true;
  await f.queue.start("s", defaults[0]);
  assert.equal(f.requests.length, 0);
  f.verify();
});
test("a live deep audit keeps all 15 messages when a shared source changes", async () => {
  const doc = initial();
  const library = new Map(doc.library.map((x) => [x.id, x]));
  const plan = () => resolvePreset(doc.list[3], library);
  const f = fixture();
  const before = expand(plan());
  const run = f.queue.start("s", plan());
  for (const text of before) {
    await tick();
    library.get("review-0").text = "next run only";
    assert.equal(f.requests.at(-1).part.text, text);
    f.begin();
    f.requests.at(-1).resolve({ ok: true });
    f.end();
  }
  await run;
  assert.equal(f.requests.length, 15);
  assert.deepEqual(expand(plan()).slice(0, 5), Array(5).fill("next run only"));
  f.verify();
});
async function completeTurn(f) {
  await tick();
  f.begin();
  f.requests.at(-1).resolve({ ok: true });
  f.end();
  await tick();
}

test("review gates survive editing, skipping and inserting duplicate text", async () => {
  const f = fixture();
  const q = f.queue;
  const run = q.start("s", defaults[0], [0]);
  await completeTurn(f);
  assert.equal(q.get("s").reason, "검토 대기");
  assert.equal(f.requests.length, 1);
  const [second, third] = q.get("s").pending;
  assert.equal(q.change("s", second.key, "edit", "revised"), true);
  assert.equal(q.change("s", third.key, "skip"), true);
  assert.equal(q.change("s", third.key, "edit", "stale"), false);
  assert.equal(q.change("s", null, "insert", "  "), false);
  q.change("s", null, "insert", "inserted");
  q.change("s", second.key, "up");
  q.change("s", second.key, "review");
  assert.equal(q.get("s").skipped, 1);
  assert.equal(q.get("s").total, 7);
  await tick();
  assert.equal(f.requests.length, 1);
  q.resume("s");
  await completeTurn(f);
  assert.equal(f.requests[1].part.text, "revised");
  assert.equal(q.get("s").reason, "검토 대기");
  assert.equal(f.requests.length, 2);
  q.resume("s");
  await tick();
  assert.equal(f.requests[2].part.text, "inserted");
  assert.equal(q.change("s", q.get("s").current.key, "edit", "late"), false);
  q.stop("s");
  await run;
  f.verify();
});

test("pause during connection and at the turn boundary; skip remaining work", async () => {
  const f = fixture(),
    q = f.queue;
  const run = q.start("s", defaults[0]);
  q.pause("s");
  await tick();
  assert.equal(f.requests.length, 0);
  q.resume("s");
  await tick();
  f.begin();
  f.requests[0].resolve({ ok: true });
  f.end();
  q.pause("s");
  await tick();
  assert.equal(f.requests.length, 1);
  assert.equal(q.get("s").completed, 1);
  for (const row of q.get("s").pending) q.change("s", row.key, "skip");
  await run;
  assert.equal(q.get("s").skipped, 5);
  assert.equal(q.get("s").active, false);
  f.verify();
});

test("stopping during turn 10 keeps user input and never sends turn 11", async () => {
  const f = fixture();
  const run = f.queue.start("s", defaults[3]);
  for (let i = 0; i < 9; i++) await completeTurn(f);
  f.begin();
  f.requests[9].resolve({ ok: true });
  const manual = { source: { rpcId: "manual" } };
  f.inbox.value["next-turn"].push(manual);
  f.inbox.notify();
  assert.equal(f.queue.get("s").reason, "외부 입력 확인");
  f.queue.stop("s");
  f.end();
  await run;
  assert.deepEqual(f.inbox.value["next-turn"], [manual]);
  assert.equal(f.requests.length, 10);
  assert.equal(f.queue.get("s").completed, 9);
  f.verify();
});

test("external queue pauses automatic sending until explicit resume", async () => {
  const f = fixture();
  const run = f.queue.start("s", defaults[0]);
  await tick();
  f.begin();
  f.requests[0].resolve({ ok: true });
  f.inbox.value["next-turn"].push({ source: { rpcId: "manual" } });
  f.inbox.notify();
  f.inbox.value["next-turn"].pop();
  f.inbox.notify();
  f.end();
  await tick();
  assert.equal(f.requests.length, 1);
  assert.equal(f.queue.get("s").reason, "외부 입력 확인");
  f.queue.resume("s");
  await tick();
  assert.equal(f.requests.length, 2);
  f.queue.stop("s");
  await run;
  f.verify();
});

test("cancel targets only a matched live turn and stops subsequent work", async () => {
  const f = fixture();
  let count = 0;
  f.session.cancel = async () => {
    count++;
    return { ok: true };
  };
  const run = f.queue.start("s", defaults[0]);
  await tick();
  await f.queue.cancel("s");
  assert.equal(count, 0);
  f.begin();
  assert.equal(f.queue.get("s").canCancel, true);
  await f.queue.cancel("s");
  await run;
  assert.equal(count, 1);
  assert.equal(f.requests.length, 1);
  f.verify();
});
test("manual turn before receipt holds queue and cannot be cancelled by plugin", async () => {
  const f = fixture(),
    q = f.queue;
  const run = q.start("s", defaults[0]);
  await tick();
  f.begin();
  f.end();
  f.begin("manual");
  f.requests[0].resolve({ ok: true });
  await tick();
  assert.equal(q.get("s").canCancel, false);
  assert.equal(q.get("s").reason, "외부 입력 확인");
  q.resume("s");
  await tick();
  assert.equal(f.requests.length, 1);
  f.end();
  q.resume("s");
  await tick();
  assert.equal(f.requests.length, 2);
  q.stop("s");
  await run;
  f.verify();
});

test("a rejected cancel does not allow the next submission", async () => {
  const f = fixture(),
    q = f.queue;
  f.session.cancel = async () => ({ ok: false });
  const run = q.start("s", defaults[0]);
  await tick();
  f.begin();
  await q.cancel("s");
  f.requests[0].resolve({ ok: true });
  f.end();
  await tick();
  assert.equal(f.requests.length, 1);
  assert.equal(q.get("s").reason, "일시정지");
  q.stop("s");
  await run;
  f.verify();
});
for (const index of [0, 1])
  test(
    "all 21 turns of full cycle " +
      index +
      " use separate requests in preview order",
    async () => {
      const doc = initial();
      const combo = doc.combos[index];
      const plan = resolvePreset(
        combo,
        new Map(doc.library.map((x) => [x.id, x])),
        new Map(doc.list.map((p) => [p.id, p])),
      );
      const expected = expand(plan);
      const f = fixture();
      const run = f.queue.start("s", plan);
      for (let i = 0; i < 21; i++) {
        await tick();
        assert.equal(f.requests.length, i + 1);
        assert.equal(f.requests[i].part.text, expected[i]);
        await completeTurn(f);
      }
      await run;
      assert.equal(f.queue.get("s").completed, 21);
      assert.equal(new Set(f.requests.map((r) => r.id)).size, 21);
      f.verify();
    },
  );
