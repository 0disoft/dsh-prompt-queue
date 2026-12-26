import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { pendingReceipts } from "../src/host-store.js";
import { profileDispatch, checkpointWriter } from "../src/dispatch.js";
import { hostSessions } from "../src/host-sessions.js";
import { verifiedTurn, trackOutcome } from "../src/host.js";

test("the receipt cursor never jumps over older holes, and its partial index is disposable", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE commands(id TEXT PRIMARY KEY,digest TEXT,created INTEGER,result TEXT)",
    );
    const put = db.prepare("INSERT INTO commands VALUES(?,?,?,?)");
    for (let i = 1; i <= 1200; i++)
      put.run(String(i), "digest", i, i === 300 || i === 799 ? null : "{}");
    assert.deepEqual([...pendingReceipts(db).keys()], ["300", "799"]);
    db.exec(
      "DROP INDEX pending_commands; UPDATE commands SET result='{}' WHERE id='300'; DELETE FROM commands WHERE created<500; VACUUM",
    );
    assert.deepEqual([...pendingReceipts(db).keys()], ["799"]);
    db.exec("UPDATE commands SET result='{}'");
    assert.equal(pendingReceipts(db).size, 0);
  } finally {
    db.close();
  }
});

test("a rolled-back grouped commit acknowledges no participant", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE writes(id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED); INSERT INTO parent VALUES(1)",
    );
    const enqueue = checkpointWriter(db, {
      reserve(id) {
        db.prepare("INSERT INTO writes VALUES (?)").run(id);
        return { revision: 1 };
      },
    });
    const results = await Promise.allSettled([enqueue(1), enqueue(2)]);
    assert.deepEqual(
      results.map((x) => x.status),
      ["rejected", "rejected"],
    );
    assert.equal(db.prepare("SELECT count(*) AS n FROM writes").get().n, 0);
    assert.equal(db.isTransaction, false);
  } finally {
    db.close();
  }
});

test("profile rotation follows membership, not arrival order, and releases a removed waiter", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const join = profileDispatch();
  let checks = 0;
  const participants = ["a", "b", "c"].map((name) => ({
    name,
    ...join(
      () => true,
      () => checks++,
    ),
  }));
  const order = [];
  for (let round = 0; round < 3; round++)
    await Promise.all(
      [...participants]
        .reverse()
        .map((p) => p.turn().then(() => order.push(p.name))),
    );
  assert.equal(order.join(""), "abcbcacab");
  const waiting = participants[0].turn();
  for (const p of participants) p.release();
  await waiting;
  t.mock.timers.tick(1000);
  assert.equal(checks, 0);
});

test("the live host rechecks interior replacements, compaction and event gaps with unchanged endpoints", async () => {
  const events = [
    { seq: 0, type: "session/title", data: {} },
    { seq: 1, type: "turn/start", data: { turn: 1 } },
    { seq: 2, type: "user/message", data: { source: { rpcId: "owned" } } },
    {
      seq: 3,
      type: "assistant/message",
      data: { turn: 1, message: { role: "assistant", content: [] } },
    },
    {
      seq: 4,
      type: "turn/end",
      data: { turn: 1, reason: { kind: "completed" } },
    },
  ];
  const session = { snapshotEvents: () => events.slice() };
  const agent = {
    id: "s",
    session,
    status: "idle",
    inbox: { nextStep: [], nextTurn: [] },
    followup() {},
    cancel() {},
  };
  const scope = {
    agents: new Map([["s", agent]]),
    sessions: new Map([["s", session]]),
  };
  const ref = hostSessions(scope, undefined).retain("s");
  try {
    const binding = await ref.ready,
      proof = { after: 0, requestId: "owned", conditional: true };
    const read = trackOutcome(binding.eventSource, 0, "owned");
    assert.equal(read().completed, true);
    const own = events[2];
    events[2] = { ...own, data: { source: { rpcId: "foreign" } } };
    assert.throws(read);
    assert.equal(verifiedTurn(binding, proof), null);
    events[2] = own;
    assert.ok(verifiedTurn(binding, proof));
    const [removed] = events.splice(3, 1);
    assert.equal(verifiedTurn(binding, proof), null);
    events.splice(3, 0, removed);
    events.shift();
    assert.equal(verifiedTurn(binding, proof), null);
  } finally {
    ref.release();
  }
});
