import test from "node:test";
import assert from "node:assert/strict";
import {
  admission,
  reasonCode,
  diagnostic,
  watchCapacity,
} from "../src/execution.js";
import { HOLD } from "../src/wire.js";
import { compilePlan } from "../src/presets.js";
import { setImmediate as tick } from "node:timers/promises";

const plan = (repeat) =>
  compilePlan({ name: "example", rows: [{ text: "sample", repeat }] });
test("one admission decision covers native batches, advanced rules and live append capacity", () => {
  assert.equal(admission(plan(13), false, 87).blocked, false);
  assert.equal(admission(plan(22), false, 87).blocked, true);
  assert.equal(admission(plan(22), true, 87, 13).shortage, true);
  assert.equal(admission(plan(1), false, 100).blocked, true);
  assert.equal(admission(plan(100), false, 0).blocked, false);
  assert.equal(admission(plan(1), false, null).available, null);
  for (const rule of [{ review: true }, { group: 1 }]) {
    const proposal = { items: [{ text: "a", ...rule }, { text: "b" }] };
    assert.equal(admission(proposal, false, 0).blocked, true);
    assert.equal(admission(proposal, true, null).blocked, false);
  }
});
test("diagnostics use a closed set and never include request contents", () => {
  for (const [reason, code] of [
    [HOLD.manual, "manual"],
    [HOLD.review, "review"],
    [HOLD.recovery, "recovery"],
    [HOLD.external, "cursor"],
  ]) {
    assert.equal(reasonCode({ reason, cause: "cursor" }), code);
  }
  assert.deepEqual(diagnostic("native", 3, "capacity"), {
    mode: "native",
    step: 3,
    reason: "capacity",
  });
  const secret = "C:/Private/session-555 prompt text";
  assert.deepEqual(diagnostic(secret, secret, secret), {
    mode: "advanced",
    step: 0,
    reason: "unknown",
  });
  assert.equal(reasonCode({ reason: HOLD.external, cause: secret }), "unknown");
});
test("live capacity counts only next-turn and releases subscribers even if closed during connect", async () => {
  let next = 87,
    fn,
    releases = 0;
  const inbox = {
    getSnapshot: () => ({ "next-turn": Array(next), "next-step": [{}] }),
    subscribe(cb) {
      fn = cb;
      return () => {
        fn = null;
      };
    },
  };
  const sessions = {
    retain: () => ({
      ready: Promise.resolve({
        sessionId: "s",
        session: { projections: { faceOf: () => inbox } },
      }),
      release() {
        releases++;
      },
    }),
  };
  const counts = [];
  const start = () => watchCapacity(sessions, "s", (n) => counts.push(n));
  start()();
  await tick();
  assert.equal(fn, undefined);
  const stop = start();
  await tick();
  next = 80;
  fn();
  stop();
  assert.equal(fn, null);
  assert.equal(releases, 2);
  assert.deepEqual(counts, [87, 80]);
});
