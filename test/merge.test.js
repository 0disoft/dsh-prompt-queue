import { describeGates } from "../src/review-targets.js";
import test from "node:test";
import assert from "node:assert/strict";
import { initial, removeSource } from "../src/library.js";
import { compare, merge, copyDraft } from "../src/merge.js";
function versions() {
  const base = initial();
  return [
    base,
    structuredClone(base),
    { ...structuredClone(base), revision: "latest" },
  ];
}
test("unrelated changes and equal edits merge at the remote revision", () => {
  const [base, draft, latest] = versions();
  draft.list[0].name = "mine";
  latest.list[1].name = "remote";
  draft.library[0].title = latest.library[0].title = "shared";
  latest.combos.pop();
  const diff = compare(base, draft, latest);
  assert.equal(diff.changes.length, 3);
  const result = merge(diff, {});
  assert.equal(result.revision, "latest");
  assert.deepEqual(
    result.list.slice(0, 2).map((x) => x.name),
    ["mine", "remote"],
  );
  assert.equal(result.combos.length, 1);
  assert.equal(result.library[0].title, "shared");
  assert.notEqual(draft.list[1].name, "remote");
});
test("a shared source conflict requires a deliberate selection or an independent copy", () => {
  const [base, draft, latest] = versions();
  draft.library[0].text = "mine";
  latest.library[0].text = "theirs";
  const diff = compare(base, draft, latest);
  assert.throws(() => merge(diff, {}), /선택/);
  for (const side of ["mine", "theirs"]) {
    const next = merge(diff, { [diff.changes[0].key]: side });
    assert.equal(next.library[0].text, side);
  }
  const copy = copyDraft(diff, "s");
  assert.equal(copy.library[0].text, "theirs");
  assert.equal(copy.library[13].text, "mine");
  assert.notEqual(copy.list[0].rows[0].ref, copy.list[4].rows[0].ref);
  assert.deepEqual(copy.combos[2].parts, [copy.list[4].id, copy.list[7].id]);
});
test("deletion vs edit and name collisions cannot silently drop a draft", () => {
  const [base, draft, latest] = versions();
  draft.library[0].text = "local";
  const diff = compare(base, draft, removeSource(latest, latest.library[0].id));
  assert.throws(() => merge(diff, {}));
  assert.equal(diff.changes.find((c) => c.kind === "library").side, null);
  assert.equal(
    copyDraft(diff, "s").library.some((x) => x.text === "local"),
    true,
  );
  const [before, a, b] = versions();
  a.list[0].name = b.list[1].name = "same";
  assert.throws(() => merge(compare(before, a, b), {}), /중복/);
});
test("a second concurrent update is compared against the version that was previewed", () => {
  const [base, draft, latest] = versions();
  draft.list[0].name = "mine";
  latest.list[1].name = "theirs";
  const candidate = merge(compare(base, draft, latest), {});
  const newer = structuredClone(latest);
  newer.revision = "newer";
  newer.list[1].name = "newest";
  const merged = merge(compare(latest, candidate, newer), {});
  assert.equal(merged.revision, "newer");
  assert.equal(merged.list[0].name, "mine");
  assert.equal(merged.list[1].name, "newest");
});

test("conflict descriptions distinguish gates by row, iteration and repeated occurrence", () => {
  const [base, draft, latest] = versions();
  const list = draft.list[3];
  assert.equal(describeGates(list, draft.list), "검토 지점 없음");
  list.gates = [{ name: "확인", rowId: list.rows[0].rowId, iteration: 1 }];
  latest.list[3].gates = [{ name: "확인", rowId: list.rows[0].rowId }];
  const diff = compare(base, draft, latest);
  const conflict = diff.changes[0];
  assert.equal(conflict.side, null);
  assert.match(describeGates(conflict.mine, draft.list), /확인 · 1행 1회차/);
  assert.match(describeGates(conflict.theirs, latest.list), /확인 · 1행 끝/);
  const c = draft.combos[0];
  c.parts = [list.id, list.id];
  c.gates = [
    { name: "first", partId: c.partIds[0], partEnd: true },
    {
      name: "second",
      partId: c.partIds[1],
      rowId: list.rows[1].rowId,
      iteration: 2,
    },
  ];
  const labels = describeGates(c, draft.list);
  assert.match(labels, /first · 1번째 목록 표현 대안 모으기 \/ 목록 끝/);
  assert.match(labels, /second · 2번째 목록 표현 대안 모으기 \/ 2행 2회차/);
});

test("the same review edits after JSON storage merge without phantom conflicts", () => {
  const [base, draft] = versions();
  const p = draft.list[3];
  p.gates = [
    {
      name: "first",
      rowId: p.rows[0].rowId,
      iteration: 1,
      partId: undefined,
      partEnd: undefined,
    },
  ];
  const c = draft.combos[0];
  c.gates = [
    {
      name: "end",
      rowId: undefined,
      partId: c.partIds[0],
      iteration: undefined,
      partEnd: true,
    },
  ];
  const latest = JSON.parse(JSON.stringify(draft));
  latest.revision = "saved";
  const diff = compare(base, draft, latest);
  assert.deepEqual(diff.changes, []);
  assert.deepEqual(merge(diff, {}), latest);
  assert.deepEqual(compare(base, latest, draft).changes, []);
  latest.list[3].gates[0].iteration = 2;
  latest.combos[0].gates[0].partId = c.partIds[1];
  const changed = compare(base, draft, latest);
  assert.equal(changed.changes.length, 2);
  assert.throws(() => merge(changed, {}), /선택/);
});
test("an absent optional field still differs from false and zero", () => {
  const [base, draft, latest] = versions();
  draft.list[0].rows[0].enabled = undefined;
  latest.list[0].rows[0].enabled = false;
  assert.equal(compare(base, draft, latest).changes[0].side, "theirs");
  latest.list[0].rows[0].repeat = 0;
  assert.throws(() => merge(compare(base, draft, latest), {}), /반복/);
});

function paired() {
  const [base, mine, theirs] = versions();
  for (const doc of [base, mine, theirs]) {
    doc.list[0].rows[0] = {
      rowId: "a",
      text: "Meet {{input.place}} {{step}}",
      inputs: true,
      variables: true,
      repeat: 1,
    };
  }
  mine.list[0].rows[0].text = "Walk at {{input.place}} {{step}}";
  theirs.list[0].rows[1].repeat = 3;
  return [base, mine, theirs];
}
test("row merge is symmetric, preserves independent edits and allows either side instead", () => {
  const [base, a, b] = paired();
  const previous = structuredClone([base, a, b]);
  for (const [draft, latest] of [
    [a, b],
    [b, a],
  ]) {
    const diff = compare(base, draft, latest);
    const [change] = diff.changes;
    assert.equal(change.side, "combined");
    assert.deepEqual(change.mineRows, draft === a ? [1] : [2]);
    assert.deepEqual(change.theirRows, draft === a ? [2] : [1]);
    const result = merge(diff, {});
    assert.equal(result.revision, latest.revision);
    assert.equal(result.list[0].rows[0].text, a.list[0].rows[0].text);
    assert.equal(result.list[0].rows[1].repeat, 3);
    assert.deepEqual(merge(diff, { [change.key]: "mine" }).list, draft.list);
    assert.deepEqual(merge(diff, { [change.key]: "theirs" }).list, latest.list);
  }
  assert.deepEqual([base, a, b], previous);
});

test("unsafe row pairs require a manual choice in both directions", () => {
  for (const mutate of [
    (p) => p.rows.reverse(),
    (p) => p.rows.pop(),
    (p) => p.rows.push({ ...p.rows[1], rowId: "new" }),
    (p) => (p.rows[0].rowId = "different"),
    (p) => (p.rows[0].rowId = p.rows[2].rowId),
    (p) => (p.rows[0].inputs = false),
    (p) => (p.rows[0].variables = false),
    (p) => (p.rows[0].text = "Meet {{input.time}} {{step}}"),
    (p) => (p.rows[0].text = "Meet {{input.place}}"),
    (p) => (p.rows[2].ref = p.rows[3].ref),
    (p) => (p.rows[1].enabled = false),
    (p) => (p.gates = [{ name: "review", rowId: "a" }]),
    (p) => (p.name = "renamed"),
    (p, d) =>
      (d.library.find((x) => x.id === p.rows[2].ref).text = "new source"),
    (p, d) => d.combos[0].parts.reverse(),
    (p, d) => d.combos.shift(),
    (p, d) =>
      (d.combos[0].gates = [
        { partId: d.combos[0].partIds[0], partEnd: true, name: "new" },
      ]),
  ]) {
    const [base, a, b] = paired();
    mutate(a.list[0], a);
    for (const [draft, latest] of [
      [a, b],
      [b, a],
    ]) {
      const diff = compare(base, draft, latest);
      const change = diff.changes.find((c) => c.kind === "list");
      assert.equal(change.side, null, String(mutate));
      assert.equal(change.combined, undefined);
      assert.throws(() => merge(diff, { [change.key]: "combined" }), /선택/);
    }
  }
});
test("unchanged related sources are required even when both writers edited them identically", () => {
  const [base, a, b] = paired();
  a.library[1].title = b.library[1].title = "new shared title";
  assert.equal(compare(base, a, b).changes[0].side, null);
  const [before, local, remote] = paired();
  local.combos[1].name = "unrelated";
  remote.library[0].text = "not referenced by this list";
  assert.equal(
    compare(before, local, remote).changes.find((c) => c.kind === "list").side,
    "combined",
  );
});

test("third writer rechecks against the reviewed revision and rejects stale combined choices", () => {
  const [base, a, b] = paired();
  const combined = merge(compare(base, a, b), {});
  const third = structuredClone(b);
  third.revision = "third";
  third.list[0].rows[2].repeat = 4;
  const result = merge(compare(b, combined, third), {});
  assert.equal(result.revision, "third");
  assert.deepEqual(
    result.list[0].rows.slice(0, 3).map((x) => x.repeat),
    [1, 3, 4],
  );
  third.list[0].rows[0].text = "Changed {{input.place}} {{step}}";
  const retry = compare(b, combined, third);
  assert.equal(retry.changes[0].side, null);
  assert.throws(
    () => merge(retry, { [retry.changes[0].key]: "combined" }),
    /선택/,
  );
});

test("final plan checks reject individually valid edits exceeding wire or turn limits together", () => {
  const [base, a, b] = versions();
  for (const d of [base, a, b]) {
    d.list[0].rows = [
      { text: "a", repeat: 5, rowId: "a" },
      { text: "b", repeat: 5, rowId: "b" },
    ];
  }
  a.list[0].rows[0].text = "a".repeat(900000);
  b.list[0].rows[1].text = "b".repeat(900000);
  const diff = compare(base, a, b);
  assert.throws(() => merge(diff, {}), /8 MiB/);
  assert.doesNotThrow(() => merge(diff, { [diff.changes[0].key]: "mine" }));
  const [origin, left, right] = versions();
  left.list[0].rows[0].repeat = 45;
  right.list[0].rows[1].repeat = 45;
  assert.throws(() => merge(compare(origin, left, right), {}), /100/);
});
