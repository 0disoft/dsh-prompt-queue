import test from "node:test";
import assert from "node:assert/strict";
import { initialState, transition, checkpoint } from "../src/state.js";
import {
  dictionary,
  restoreDictionary,
  delta,
  applyDelta,
} from "../src/checkpoint.js";

const json = (value) => JSON.parse(JSON.stringify(value));
const pending = Object.freeze(
  [1, 2, 3, 4].map((key) =>
    Object.freeze({ key, text: "repeat", review: key === 4, group: 1 }),
  ),
);
const start = Object.freeze(
  initialState({ name: "demo", runId: "run", pending }),
);
const turn = [
  { type: "reserve" },
  { type: "prepare", requestId: "id", after: 0 },
  { type: "running" },
  { type: "accepted", status: "ok" },
  { type: "completed", none: true },
];

test("recovery preserves repeats after an external hold even with a verified none", () => {
  const first = turn.reduce(transition, start);
  const running = turn.slice(0, -1).reduce(transition, first);
  const state = checkpoint(
    transition(running, { type: "hold", reason: "외부 입력 확인", cause: "pending" }),
  );
  const recovered = initialState({
    name: state.name,
    runId: state.runId,
    pending: state.pending,
    record: { state, result: "completed", none: true },
    decision: "done",
  });
  assert.equal(recovered.completed, 2);
  assert.equal(recovered.prior, null);
  assert.equal(recovered.autoSkipped, 0);
  assert.deepEqual(recovered.pending, pending.slice(2));
});

test("replaying events preserves prior snapshots, repeated skips and review points", () => {
  const events = [
    ...turn,
    ...turn,
    { type: "hold", reason: "일시정지" },
    { type: "resume" },
    { type: "change", action: "insert", nextKey: 5, value: "first" },
    { type: "change", action: "up", key: 4 },
    { type: "change", action: "edit", key: 5, value: "edit" },
    ...turn,
  ];
  const replay = () =>
    events.reduce(
      (state, event) => transition(Object.freeze(state), event),
      start,
    );
  const end = replay();
  assert.deepEqual(end, replay());
  assert.equal(end.reason, "검토 대기");
  assert.equal(end.autoSkipped, 1);
  assert.equal(end.pending[0].text, "edit");
  assert.equal(start.pending.length, 4);
  assert.equal(turn.slice(0, 4).reduce(transition, start).phase, "running");
});

test("dictionary and patches reproduce every persisted snapshot over JSON", () => {
  let state = start;
  const first = json(dictionary(checkpoint(start)));
  assert.deepEqual(first.bodies, ["repeat"]);
  let stored = restoreDictionary(first),
    before = start;
  for (const event of [
    { type: "change", action: "down", key: 1 },
    { type: "change", action: "edit", key: 1, value: "changed" },
    ...turn.slice(0, 2),
    { type: "return" },
    ...turn,
    { type: "change", action: "insert", nextKey: 5, value: "hello" },
    ...turn.slice(0, 4),
    { type: "cancel" },
    { type: "cancelFailed" },
  ]) {
    state = transition(state, event);
    if (event.type === "reserve") continue;
    const patch = json(delta(checkpoint(before), checkpoint(state)));
    if (event.type !== "change") assert.equal(patch.items, undefined);
    if (["accepted", "running"].includes(event.type))
      assert.equal(patch.order, undefined);
    stored = applyDelta(stored, patch);
    before = state;
    assert.deepEqual(json(stored), json(checkpoint(state)));
  }
  assert.throws(() => applyDelta(stored, { runId: "run", current: 999 }));
  assert.throws(() => restoreDictionary({ ...first, bodies: [] }));
});
