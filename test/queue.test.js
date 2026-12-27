import { check, foreignPending, outcome, trackOutcome } from "../src/host.js";
import { initial, resolvePreset } from "../src/library.js";
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { defaults, expand, compilePlan, describePlan } from "../src/presets.js";
import { batchRemovalLabels } from "../src/progress.js";
import { createQueue } from "../src/runner.js";

function observable(value) {
  const set = new Set();
  let subscribed = 0;
  return {
    value,
    getSnapshot: () => value,
    subscribe(fn) {
      subscribed++;
      set.add(fn);
      return () => set.delete(fn);
    },
    notify() {
      for (const f of set) f();
    },
    size: () => set.size,
    subscriptions: () => subscribed,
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
  session.cancel = async () => ({ ok: false });
  session.beginSubmission = () => ({
    abandon() {},
    requestId: "r" + requests.length,
  });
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
    eventSource,
    requests,
    push,
    session,
    inbox,
    begin,
    end,
    remaining: () =>
      [session, inbox, eventSource].reduce((n, s) => n + s.size(), 0),
    subscriptions: () =>
      [session, inbox, eventSource].map((x) => x.subscriptions()),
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
  f.push("assistant/message", {
    turn: f.requests.length,
    message: { role: "assistant", content: [{ type: "text", text: "ok" }] },
  });
  f.requests.at(-1).resolve({ ok: true });
  f.end();
  await tick();
}

for (const checked of [true, false]) {
  test(`repeated review requests preserve the selected state (${checked})`, async () => {
    const f = fixture();
    const q = f.queue;
    const run = q.start("s", defaults[0], checked ? [0] : [0, 1]);
    await completeTurn(f);
    const [second] = q.get("s").pending;
    assert.equal(second.review, !checked);
    for (let i = 0; i < 2; i++) {
      assert.ok(q.change("s", second.key, "review", checked));
      assert.equal(q.get("s").pending[0].review, checked);
    }
    q.resume("s");
    await completeTurn(f);
    assert.equal(f.requests.length, checked ? 2 : 3);
    assert.equal(q.get("s").reason, checked ? "검토 대기" : "");
    q.stop("s");
    await run;
    f.verify();
  });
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
  assert.equal(f.queue.get("s").cause, "pending");
  f.queue.resume("s");
  assert.equal(f.queue.get("s").cause, undefined);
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
const empty = 'OK\n{"pq_result":"none"}';
const found = '{"pq_result":"found"}';
async function reportTurn(f, text, options = {}) {
  await tick();
  f.begin();
  const turn = f.requests.length;
  const message = { role: "assistant", content: [{ type: "text", text }] };
  f.push("assistant/message", { turn, message, ...options });
  f.requests.at(-1).resolve({ ok: true });
  f.end();
  await tick();
}
const audit = {
  name: "audit",
  rows: [
    { text: "check", earlyStop: true, repeat: 5 },
    { text: "next", repeat: 1 },
  ],
};

for (const evidence of ["splice", "inbox"])
  test("withdrawn user input prevents conditional skips via " + evidence, async () => {
    const f = fixture();
    const run = f.queue.start("s", { ...audit, rows: [audit.rows[0]] });
    await reportTurn(f, empty);
    f.begin();
    const manual = { source: { kind: "user", rpcId: "other" } };
    const target = "next-turn";
    if (evidence === "splice") {
      f.push("agent/inbox/spliced", { target, inserted: [manual], removedCount: 0 });
      f.push("agent/inbox/spliced", { target, inserted: [], removedCount: 1 });
    } else {
      f.inbox.value[target].push(manual);
      f.inbox.notify();
      f.inbox.value[target].pop();
      f.inbox.notify();
    }
    f.push("assistant/message", {
      turn: 2,
      message: { role: "assistant", content: [{ type: "text", text: empty }] },
    });
    f.requests[1].resolve({ ok: true });
    f.end();
    await tick();
    const held = f.queue.get("s");
    assert.equal(held.reason, "외부 입력 확인");
    assert.equal(held.completed, 2);
    assert.equal(held.autoSkipped, 0);
    assert.equal(held.pending.length, 3);
    f.queue.resume("s");
    await reportTurn(f, empty);
    assert.equal(f.requests.length, 4);
    f.queue.stop("s");
    await run;
    f.verify();
  });

test("only two consecutive structured final results can skip a group", async () => {
  const f = fixture(),
    run = f.queue.start("s", audit);
  await reportTurn(f, empty);
  await reportTurn(f, empty);
  assert.equal(f.requests[2].part.text, "next");
  await reportTurn(f, empty);
  await run;
  assert.equal(f.queue.get("s").autoSkipped, 3);
  f.verify();
});
for (const [reason, text, extra] of [
  ["found", found],
  ["not JSON", "없음"],
  ["missing", ""],
  ["contradiction", found + "\n" + empty],
  ["code block", "```json\n" + empty + "\n```"],
  ["indented code", 'Example:\n\n    {"pq_result":"none"}'],
  ["tab-indented code", 'Example:\n\n\t{"pq_result":"none"}'],
  ["wrong turn", empty, { turn: 99 }],
  ["interrupted", empty, { interrupted: true }],
  [
    "tool call",
    empty,
    {
      message: {
        role: "assistant",
        content: [{ type: "text", text: empty }, { type: "tool-call" }],
      },
    },
  ],
])
  test("break the streak on " + reason, async () => {
    const f = fixture(),
      run = f.queue.start("s", audit);
    await reportTurn(f, empty);
    await reportTurn(f, text, extra);
    await reportTurn(f, empty);
    assert.match(f.requests[3].part.text, /pq_result/);
    assert.equal(f.queue.get("s").skipped, 0);
    f.queue.stop("s");
    await run;
    f.verify();
  });
test("a none example in an unterminated tilde fence cannot skip queued prompts", async () => {
  const f = fixture();
  const run = f.queue.start("s", audit);
  await reportTurn(f, empty);
  await reportTurn(f, 'Example:\n  ~~~json\n{"pq_result":"none"}');
  const snapshot = f.queue.get("s");
  f.queue.stop("s");
  await run;
  f.verify();
  assert.equal(snapshot.autoSkipped, 0);
  assert.match(f.requests[2].part.text, /pq_result/);
});

test("a later final answer supersedes an earlier none marker", async () => {
  const f = fixture(),
    run = f.queue.start("s", audit);
  await reportTurn(f, empty);
  f.begin();
  for (const text of [empty, found])
    f.push("assistant/message", {
      turn: 2,
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
  f.requests[1].resolve({ ok: true });
  f.end();
  await tick();
  assert.equal(f.queue.get("s").skipped, 0);
  f.queue.stop("s");
  await run;
  f.verify();
});
test("edited prompts and review gates are never silently skipped", async () => {
  const f = fixture(),
    run = f.queue.start("s", audit, [3]);
  await reportTurn(f, empty);
  f.queue.change("s", f.queue.get("s").pending[0].key, "edit", "custom");
  await reportTurn(f, empty);
  assert.equal(f.requests.at(-1).part.text, "custom");
  f.queue.stop("s");
  await run;
  const g = fixture(),
    second = g.queue.start("s", audit, [3]);
  await reportTurn(g, empty);
  await reportTurn(g, empty);
  assert.equal(g.queue.get("s").skipped, 1);
  assert.equal(g.queue.get("s").current.review, true);
  g.queue.stop("s");
  await second;
});
for (const count of [15, 21, 100])
  test(
    "session subscriptions and update counts for " + count + " turns",
    async (t) => {
      const f = fixture();
      let updates = 0,
        other = 0;
      const off = f.queue.subscribe("s", () => updates++);
      const offOther = f.queue.subscribe("other", () => other++);
      const run = f.queue.start("s", {
        name: "fixed",
        rows: [{ text: "check", repeat: count }],
      });
      for (let i = 0; i < count; i++) await reportTurn(f, empty);
      await run;
      off();
      offOther();
      f.verify();
      assert.equal(other, 0);
      assert.equal(f.requests.length, count);
      assert.deepEqual(f.subscriptions(), [1, 1, 1]);
      assert.ok(updates <= 4 * count + 2);
      t.diagnostic(
        JSON.stringify({
          count,
          updates,
          subscriptions: f.subscriptions(),
          remaining: f.remaining(),
        }),
      );
    },
  );
test("refused live edits and insertions leave the active run unchanged", async () => {
  const f = fixture(),
    q = f.queue;
  const run = q.start("s", defaults[0]);
  await tick();
  q.pause("s");
  const before = q.get("s");
  const text = "가".repeat(2800000);
  for (const action of ["insert", "edit"]) {
    assert.equal(q.change("s", before.pending[0].key, action, text), false);
    const after = q.get("s");
    assert.deepEqual(after.pending, before.pending);
    assert.deepEqual(after.current, before.current);
    assert.equal(after.total, before.total);
    assert.equal(after.reason, before.reason);
    assert.match(after.notice, /8 MiB/);
  }
  q.stop("s");
  await run;
  f.verify();
});
test("execute the frozen preview exactly, including literal edits and review gates", async () => {
  const f = fixture();
  const preset = {
    name: "repeat",
    rows: [
      {
        text: "{{step}} / {{repeat_index}}",
        step: 1,
        repeat: 3,
        earlyStop: true,
      },
    ],
  };
  const preview = compilePlan(preset, { session: "s" });
  const items = preview.items.slice();
  items[1] = {
    text: "{{step}} / {{repeat_index}}",
    origin: items[1].origin,
    detached: true,
  };
  const plan = compilePlan(
    { name: "repeat", items },
    { session: "s", reviews: [0] },
  );
  const run = f.queue.start("s", plan);
  await completeTurn(f);
  assert.equal(f.queue.get("s").reason, "검토 대기");
  assert.equal(f.requests.length, 1);
  f.queue.resume("s");
  await completeTurn(f);
  await completeTurn(f);
  await run;
  assert.deepEqual(
    f.requests.map((r) => r.part.text),
    plan.items.map((r) => r.text),
  );
  f.verify();
});
test("record recent use only once after first accepted prompt", async () => {
  const f = fixture();
  let calls = 0;
  const start = () =>
    f.queue.start(
      "s",
      { name: "demo", rows: [{ text: "hello", repeat: 2 }] },
      undefined,
      () => {
        calls++;
      },
    );
  f.session.prompt = async () => ({ ok: false });
  await start();
  assert.equal(calls, 0);
  const normal = fixture();
  const run = normal.queue.start(
    "s",
    { name: "demo", rows: [{ text: "hello", repeat: 2 }] },
    undefined,
    () => {
      calls++;
    },
  );
  await tick();
  for (let i = 0; i < 2; i++) {
    normal.requests.at(-1).resolve({ ok: true });
    normal.begin();
    normal.end();
    await tick();
  }
  await run;
  assert.equal(calls, 1);
});

for (const [name, breakHost] of [
  ["cancel", (f) => delete f.session.cancel],
  ["reserve", (f) => delete f.session.beginSubmission],
  ["prompt", (f) => delete f.session.prompt],
  ["events", (f) => delete f.eventSource.subscribe],
  ["inbox", (f) => (f.session.projections.faceOf = () => null)],
  [
    "submission",
    (f) => (f.session.beginSubmission = () => ({ requestId: "id" })),
  ],
  [
    "RPC",
    (f) =>
      (f.session.beginSubmission = () => ({ requestId: "", abandon() {} })),
  ],
  ["pending", (f) => delete f.session.value.pendingSubmissions],
  [
    "sequence",
    (f) => f.eventSource.value.entries.push({ type: "event", event: {} }),
  ],
])
  test("missing DSH contract blocks initial prompt: " + name, async () => {
    const f = fixture();
    breakHost(f);
    await f.queue.start("s", defaults[0]);
    assert.match(f.queue.get("s").status, /DSH/);
    assert.equal(f.requests.length, 0);
    f.verify();
  });
test("missing final message on a conditional turn blocks subsequent submissions", async () => {
  const f = fixture();
  const run = f.queue.start("s", audit);
  await tick();
  f.requests[0].resolve({ ok: true });
  f.begin();
  f.end();
  await run;
  assert.match(f.queue.get("s").status, /최종 메시지/);
  assert.equal(f.requests.length, 1);
  f.verify();
});

test("unfilled input plans never submit; a confirmed preview is sent verbatim", async () => {
  const f = fixture();
  const raw = {
    name: "Walk",
    rows: [{ text: "Meet {{input.place}}", inputs: true, repeat: 1 }],
  };
  await f.queue.start("s", raw);
  await f.queue.start("s", describePlan(raw));
  assert.equal(f.requests.length, 0);
  const final = compilePlan(raw, {
    values: new Map([["place", "here {{input.place}}"]]),
    session: "s",
  });
  const run = f.queue.start("s", final);
  await tick();
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].part.text, final.items[0].text);
  f.begin();
  f.requests[0].resolve({ ok: true });
  f.end();
  await run;
  f.verify();
});

const batchPlan = (name, repeat) => ({ name, rows: [{ text: name, repeat }] });
test("four 22-turn cycles leave 87 pending; reject a fifth atomically, allow exactly 13", async () => {
  const f = fixture(),
    q = f.queue,
    plan = batchPlan("cycle", 22);
  const done = q.start("s", plan);
  await tick();
  for (let i = 0; i < 3; i++) assert.equal(q.append("s", plan), true);
  const before = q.get("s");
  assert.equal(before.total, 88);
  assert.equal(before.pending.length, 87);
  assert.equal(before.free, 13);
  assert.equal(q.append("s", plan), false);
  assert.deepEqual(q.get("s").pending, before.pending);
  assert.equal(q.get("s").total, 88);
  assert.match(q.get("s").notice, /13.*22/);
  assert.equal(q.append("s", batchPlan("fill", 13)), true);
  assert.equal(q.get("s").pending.length, 100);
  assert.equal(q.append("s", batchPlan("extra", 1)), false);
  assert.equal(q.change("s", null, "insert", "extra"), false);
  await completeTurn(f);
  assert.equal(q.get("s").free, 1);
  assert.equal(q.append("s", batchPlan("last", 1)), true);
  for (let i = 0; i < 101; i++) await completeTurn(f);
  assert.equal((await done).completed, 102);
  assert.deepEqual(
    f.requests.map((x) => x.part.text),
    [...Array(88).fill("cycle"), ...Array(13).fill("fill"), "last"],
  );
  assert.equal(q.append("s", plan), false);
  f.verify();
});
test("moves and removes only the chosen occurrence, without changing active turn", async () => {
  const f = fixture(),
    q = f.queue;
  const done = q.start("s", batchPlan("first", 1));
  await tick();
  for (const name of ["A", "B", "A"])
    assert.ok(q.append("s", batchPlan(name, 2)));
  const [a, , b, , , last] = q.get("s").pending;
  assert.ok(q.change("s", b.key, "batchUp"));
  assert.ok(q.change("s", b.key, "batchDown"));
  assert.ok(q.change("s", last.key, "batchUp"));
  assert.ok(q.change("s", a.key, "removeBatch"));
  assert.deepEqual(
    q.get("s").pending.map((x) => x.batch),
    [last.batch, last.batch, b.batch, b.batch],
  );
  for (let i = 0; i < 5; i++) await completeTurn(f);
  assert.equal((await done).skipped, 2);
  assert.deepEqual(
    f.requests.map((x) => x.part.text),
    ["first", "A", "A", "B", "B"],
  );
  f.verify();
});
test("removal counts all split blocks of one reservation, even with identical names", async () => {
  const f = fixture();
  const q = f.queue;
  const done = q.start("s", batchPlan("first", 1));
  await tick();
  assert.ok(q.append("s", batchPlan("A", 2)));
  assert.ok(q.append("s", batchPlan("A", 2)));
  const [a, second, b, last] = q.get("s").pending;
  assert.ok(q.change("s", b.key, "up"));
  const { pending } = q.get("s");
  assert.deepEqual(pending.map((x) => x.key), [a.key, b.key, second.key, last.key]);
  const labels = batchRemovalLabels(pending);
  assert.equal(labels.size, 2);
  assert.equal(labels.get(second.batch), "예약 제거 · 2턴");
  assert.ok(q.change("s", second.key, "removeBatch"));
  assert.deepEqual(q.get("s").pending.map((x) => x.key), [b.key, last.key]);
  for (let i = 0; i < 3; i++) await completeTurn(f);
  assert.equal((await done).skipped, 2);
  f.verify();
});

test("conditional early termination cannot cross appended plan boundaries", async () => {
  const f = fixture(),
    plan = {
      name: "scan",
      rows: [{ text: "scan", repeat: 3, earlyStop: true }],
    };
  const done = f.queue.start("s", plan);
  await tick();
  assert.ok(f.queue.append("s", plan));
  await reportTurn(f, found);
  await reportTurn(f, found);
  await reportTurn(f, empty);
  await reportTurn(f, empty);
  assert.equal(f.queue.get("s").autoSkipped, 0);
  await reportTurn(f, empty);
  assert.equal((await done).autoSkipped, 1);
  f.verify();
});
test("an oversized combined checkpoint or invalid input rejects the entire append", async () => {
  const f = fixture(),
    plan = batchPlan("base", 2);
  plan.rows[0].text = "x".repeat(1500000);
  const done = f.queue.start("s", plan);
  await tick();
  const before = f.queue.get("s");
  assert.equal(
    f.queue.append("s", {
      name: "huge",
      rows: [{ text: "y".repeat(1000000), repeat: 6 }],
    }),
    false,
  );
  assert.match(f.queue.get("s").notice, /8 MiB/);
  assert.equal(
    f.queue.append("s", {
      name: "bad",
      rows: [
        { text: "ok", repeat: 1 },
        { text: "", repeat: 1 },
      ],
    }),
    false,
  );
  assert.deepEqual(f.queue.get("s").pending, before.pending);
  f.queue.stop("s");
  await done;
  f.verify();
});

test("PTC and instruction context within a matched turn do not block the next send", async () => {
  const f = fixture();
  const run = f.queue.start("s", {
    name: "two",
    rows: [
      { text: "first", repeat: 1 },
      { text: "second", repeat: 1 },
    ],
  });
  await tick();
  f.begin();
  for (const source of [
    { kind: "ptc-mode" },
    { kind: "chatgpt-connect-advisor", form: "instructions" },
    { kind: "agent-instructions", form: "instructions" },
    { kind: "compact-checkpoint", compactionId: "checkpoint" },
    { kind: "tool-jobs", form: "notice" },
    { kind: "todo-reminder", form: "snapshot" },
    { kind: "model-selection", form: "notice" },
  ])
    f.push("user/message", { source });
  f.requests[0].resolve({ ok: true });
  await tick();
  assert.equal(f.requests.length, 1);
  f.end();
  await tick();
  assert.deepEqual(
    f.requests.map((r) => r.part.text),
    ["first", "second"],
  );
  await completeTurn(f);
  assert.equal((await run).completed, 2);
  f.verify();
});
for (const source of [
  { kind: "user", rpcId: "different" },
  { kind: "ptc-mode", rpcId: "different" },
  { kind: "runtime-context", rpcId: "different" },
  { kind: "unknown", form: "instructions" },
  { kind: "agent-message" },
  { kind: "compact-checkpoint" },
  { kind: "tool-jobs", form: "instructions" },
  { kind: "user" },
]) {
  test(
    "a separate or unrecognized message still stops dispatch: " + source.kind,
    async () => {
      const f = fixture();
      const run = f.queue.start("s", defaults[0]);
      await tick();
      f.begin();
      f.push("user/message", { source });
      f.requests[0].resolve({ ok: true });
      f.end();
      await tick();
      assert.equal(f.requests.length, 1);
      assert.equal((await run).completed, 0);
      f.verify();
    },
  );
}

test("internal next-step instructions wait for inbox drain without a manual resume", async () => {
  const f = fixture();
  const run = f.queue.start("s", batchPlan("auto", 2));
  await tick();
  f.begin();
  f.requests[0].resolve({ ok: true });
  f.inbox.value["next-step"].push({
    source: { kind: "agent-instructions", form: "instructions" },
  });
  f.inbox.notify();
  f.end();
  await tick();
  assert.equal(f.requests.length, 1);
  f.inbox.value["next-step"].pop();
  f.inbox.notify();
  await tick();
  assert.equal(f.requests.length, 2);
  await completeTurn(f);
  assert.equal((await run).completed, 2);
  f.verify();
});

const advisor = { kind: "chatgpt-connect-advisor", form: "instructions" };

test("live and recovery checks distinguish a busy inbox from foreign input", () => {
  const own = { kind: "user", rpcId: "self" };
  for (const [target, source, foreign] of [
    ["next-step", advisor, false],
    ["next-turn", advisor, true],
    ["next-step", own, false],
    ["next-turn", own, false],
    ["next-step", { ...advisor, rpcId: "other" }, true],
  ]) {
    const { session, inbox } = fixture();
    inbox.value[target].push({ source });
    session.value.pendingSubmissions = [{ requestId: "self" }];
    let holds = 0;
    assert.equal(
      check(session, inbox, "self", () => holds++),
      false,
    );
    assert.equal(holds, Number(foreign));
    assert.equal(foreignPending(session.value, inbox.value, "self"), foreign);
    session.value.pendingSubmissions = [];
    assert.equal(
      foreignPending(session.value, inbox.value),
      source !== advisor || target !== "next-step",
    );
    assert.throws(() => check(session, inbox), { evidence: "pending" });
  }
});

for (const [target, source] of [
  ["next-step", { ...advisor, rpcId: "manual" }],
  ["next-step", { kind: "user" }],
  ["next-step", { kind: "unknown", form: "instructions" }],
  ["next-turn", advisor],
]) {
  test(
    "advisor does not mask external " + target + " " + source.kind,
    async () => {
      const f = fixture();
      const run = f.queue.start("s", defaults[0]);
      await tick();
      f.begin();
      f.requests[0].resolve({ ok: true });
      f.inbox.value["next-step"].push({ source: advisor });
      f.inbox.value[target].push({ source });
      f.inbox.notify();
      f.inbox.value["next-step"] = [];
      f.inbox.value["next-turn"] = [];
      f.inbox.notify();
      f.end();
      await tick();
      assert.equal(f.queue.get("s").reason, "외부 입력 확인");
      assert.equal(f.requests.length, 1);
      f.queue.stop("s");
      await run;
      f.verify();
    },
  );
}

for (const count of [14, 23, 100])
  test(
    "unattended PTC + advisor, alternating completion and receipt order: " +
      count +
      " x 10",
    async () => {
      for (let round = 0; round < 10; round++) {
        const f = fixture();
        const rows = Array.from({ length: count }, (_, i) => ({
          text: "item-" + i,
          repeat: 1,
        }));
        const done = f.queue.start("s", { name: "batch", rows });
        for (const [i, row] of rows.entries()) {
          await tick();
          assert.equal(f.requests.length, i + 1);
          const req = f.requests[i];
          assert.equal(req.part.text, row.text);
          f.begin();
          f.push("user/message", { source: { kind: "ptc-mode" } });
          const source = {
            kind: "chatgpt-connect-advisor",
            form: "instructions",
          };
          f.inbox.value["next-step"] = [{ source }];
          f.inbox.notify();
          f.inbox.value["next-step"] = [];
          f.inbox.notify();
          f.push("user/message", { source });
          const early = (i + round) % 2 === 0;
          if (early) req.resolve({ ok: true });
          else f.end();
          await tick();
          assert.equal(f.requests.length, i + 1);
          if (early) f.end();
          else req.resolve({ ok: true });
        }
        assert.equal((await done).completed, count);
        assert.equal(new Set(f.requests.map((x) => x.id)).size, count);
        f.verify();
      }
    },
  );

test("10,000 events in small batches agree with a fresh scan at every notification", (t) => {
  const entries = [];
  const source = { getSnapshot: () => ({ entries }) };
  const read = trackOutcome(source, -1, "q");
  const inspected = new Set();
  let incremental = 0,
    full = 0;
  function push(type, data = {}) {
    const event = { type, data, seq: entries.length };
    entries.push({
      type: "event",
      get event() {
        inspected.add(event.seq);
        return event;
      },
    });
  }
  push("turn/start", { turn: 1 });
  push("user/message", { source: { kind: "user", rpcId: "q" } });
  for (let batch = 1; batch <= 1000; batch++) {
    while (entries.length < batch * 10 && entries.length < 9998)
      push(
        [
          "tool/result",
          "step/start",
          "assistant/attempt",
          "tool/output",
          "user/message",
        ][entries.length % 5],
        { source: { kind: "ptc-mode" } },
      );
    if (batch === 1000) {
      push("assistant/message", {
        turn: 1,
        message: {
          role: "assistant",
          content: [{ type: "text", text: '{"pq_result":"none"}' }],
        },
      });
      push("turn/end", { turn: 1, reason: { kind: "completed" } });
    }
    inspected.clear();
    const result = read();
    incremental += inspected.size;
    inspected.clear();
    assert.deepEqual(result, outcome(source, -1, "q"));
    full += inspected.size;
    if (batch === 1000) assert.equal(result.none, true);
  }
  assert.equal(entries.length, 10000);
  t.diagnostic(JSON.stringify({ incremental, full }));
  assert.ok(incremental <= full * 0.3);
});

test("cursor invalidation after replacement, truncation, reordered events and late conflicts", () => {
  const event = (seq, type, data) => ({
    type: "event",
    event: { seq, type, data },
  });
  const begin = event(0, "turn/start", { turn: 1 });
  const message = (id) =>
    event(1, "user/message", { source: { kind: "user", rpcId: id } });
  const tool = event(2, "tool/result", {});
  const log = { entries: [begin, message("q"), tool] };
  const source = { getSnapshot: () => log };
  const read = trackOutcome(source, -1, "q");
  function compare() {
    const inspect = (fn) => {
      try {
        return fn();
      } catch (error) {
        return { error: error.evidence };
      }
    };
    const actual = inspect(read);
    assert.deepEqual(
      actual,
      inspect(() => outcome(source, -1, "q")),
    );
    return actual;
  }
  assert.ok(compare().matched);
  log.entries = [begin, message("other"), tool];
  assert.equal(compare().error, "conflict");
  log.entries = [begin, message("q"), tool];
  assert.ok(compare().matched);
  log.entries.length = 1;
  assert.equal(compare().matched, false);
  log.entries.push(message("q"), tool);
  assert.ok(compare().matched);
  log.entries[1] = message("other");
  assert.equal(compare().error, "conflict");
  log.entries[1] = message("q");
  compare();
  log.entries.push(event(-1, "step/start", {}));
  assert.equal(compare().matched, false);
  log.entries.pop();
  compare();
  log.entries.push(event(NaN, "tool/result", {}));
  assert.equal(compare().error, "sequence");
  log.entries.pop();
  compare();
  log.entries.push(
    event(3, "turn/end", { turn: 1, reason: { kind: "completed" } }),
  );
  assert.ok(compare().completed);
  log.entries.push(event(4, "turn/start", { turn: 2 }));
  assert.ok(compare().followed);
});
