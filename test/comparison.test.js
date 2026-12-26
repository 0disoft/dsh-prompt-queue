import test from "node:test";
import assert from "node:assert/strict";
import { compareRuns } from "../src/comparison.js";

const recovered = {
  end: "cancelled",
  recovered: true,
  ms: 23000,
  total: 4,
  completed: 1,
  manual: 1,
  auto: 1,
  unfinished: 1,
  steps: [
    { kind: "confirmed", ms: 120 },
    { kind: "skip", ms: 90 },
    { kind: "auto", ms: 0 },
    { kind: "pending", ms: 600 },
  ],
};
const failed = {
  end: "error",
  recovered: false,
  ms: 8000,
  total: 4,
  completed: 2,
  manual: 0,
  auto: 0,
  unfinished: 2,
  steps: [
    { kind: "found", ms: 200 },
    { kind: "invalid", ms: 250 },
    { kind: "pending", ms: 150 },
    { kind: "pending", ms: 0 },
  ],
};

test("comparison needs two distinct selections in the current snapshot", () => {
  for (const items of [[], [failed], [failed, recovered]]) {
    assert.equal(compareRuns(items, "", "0"), null);
    assert.equal(compareRuns(items, "0", "0"), null);
    assert.equal(compareRuns(items, "0", "19"), null);
  }
});
test("compare first and last of 20 summaries by selection order, including recovery and failure", () => {
  const items = Array.from({ length: 20 }, (_, i) =>
    structuredClone(i ? failed : recovered),
  );
  const original = structuredClone(items);
  const result = compareRuns(items, "0", "19");
  assert.equal(result.a.end, "cancelled");
  assert.equal(result.a.recovered, true);
  assert.equal(result.b.end, "error");
  assert.deepEqual(result.diff, {
    total: 0,
    completed: 1,
    manual: -1,
    auto: -1,
    unfinished: 1,
    ms: -15000,
  });
  assert.deepEqual(
    result.steps,
    recovered.steps.map((a, i) => ({ a, b: failed.steps[i] })),
  );
  assert.equal(compareRuns(items, "19", "0").diff.ms, 15000);
  assert.deepEqual(items, original);
});
test("different lengths only compare totals even with equal elapsed times", () => {
  const longer = {
    ...failed,
    total: 5,
    unfinished: 3,
    steps: [...failed.steps, { kind: "pending", ms: 0 }],
  };
  const result = compareRuns([failed, longer], "0", "1");
  assert.equal(result.steps, null);
  assert.equal(result.diff.total, 1);
  assert.equal(result.diff.ms, 0);
});

test("legacy and linked summaries compare handoff volume independently of completion", () => {
  const linked = { ...failed, mode: "transfer", transferred: 2 };
  assert.equal(compareRuns([failed, linked], "0", "1").diff.transferred, 2);
  assert.equal(compareRuns([failed, linked], "1", "0").diff.completed, 0);
});
