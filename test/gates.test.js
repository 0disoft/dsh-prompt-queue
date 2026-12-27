import { admission } from "../src/execution.js";
import { createCatalog } from "../src/catalog.js";
import { compare, merge } from "../src/merge.js";
import { showIterations } from "../src/review-targets.js";
import assert from "node:assert/strict";
import test from "node:test";
import {
  initial,
  resolvePreset,
  validate,
  withCombinations,
  move,
} from "../src/library.js";
import { compilePlan } from "../src/presets.js";
import { prepareImport, encode } from "../src/transfer.js";
import { summary, taskLabel, nextReview, reviewAfter } from "../src/progress.js";
import { initialState, transition } from "../src/state.js";
function plan(doc, preset = doc.combos[0]) {
  return compilePlan(
    resolvePreset(
      preset,
      new Map(doc.library.map((x) => [x.id, x])),
      new Map(doc.list.map((x) => [x.id, x])),
    ),
  );
}
test("legacy identities are stable without imposing new approvals", () => {
  const old = initial();
  for (const list of old.list) for (const row of list.rows) delete row.rowId;
  for (const p of old.combos) delete p.partIds;
  const doc = withCombinations(old);
  assert.deepEqual(doc, withCombinations(structuredClone(old)));
  assert.equal(summary(plan(doc).items), "최대 21턴 · 검토 없음");
});
test("list and occurrence gates survive reorder, duplicate parts, selected export and import", () => {
  const doc = initial(),
    c = doc.combos[0],
    p = doc.list[0];
  c.parts[1] = p.id;
  p.gates = [{ name: "목록", rowId: p.rows[0].rowId }];
  c.gates = [{ name: "조합", partId: c.partIds[1], rowId: p.rows[0].rowId }];
  assert.equal(
    summary(plan(doc).items),
    "최대 12턴 · 검토 1턴 후 목록, 7턴 후 목록 · 조합",
  );
  p.rows = move(p.rows, 0, 1);
  c.parts = move(c.parts, 1, -1);
  c.partIds = move(c.partIds, 1, -1);
  const copy = prepareImport(initial(), encode(doc, c.id));
  assert.equal(
    summary(plan(copy.merged, copy.combos[0]).items),
    "최대 12턴 · 검토 2턴 후 목록 · 조합, 8턴 후 목록",
  );
  const snapshot = plan(doc);
  assert.equal(
    compilePlan(snapshot, { reviews: [] }).items.some((i) => i.review),
    false,
  );
  assert.ok(snapshot.items[1].review);
  p.rows[1].enabled = false;
  assert.throws(() => plan(doc), /다시 지정/);
  assert.throws(() => validate(doc), /다시 지정/);
  p.rows[1].enabled = true;
  c.partIds[0] = "replacement";
  assert.throws(() => plan(doc), /다시 지정/);
});
test("early stop preserves a named review and frozen task provenance", () => {
  const doc = initial(),
    deep = doc.list[3],
    row = deep.rows[0];
  row.earlyStop = true;
  deep.gates = [{ name: "제목 점검", rowId: row.rowId }];
  const { name, items } = plan(doc, deep);
  deep.name = "changed";
  doc.library.find((x) => x.id === row.ref).title = "changed";
  assert.match(taskLabel(items[2]), /표현 대안 모으기.*제목 3회차/);
  assert.match(nextReview(null, items), /제목 점검.*5회차/);
  let s = initialState({ name, pending: items, runId: "x" });
  for (let i = 0; i < 3; i++) {
    s = transition(s, { type: "reserve" });
    s = transition(s, { type: "completed", none: true });
  }
  assert.equal(s.autoSkipped, 2);
  assert.equal(s.reason, "검토 대기");
  assert.equal(s.waitingReview, "제목 점검");
  row.repeat = 3;
  assert.equal(plan(doc, deep).items[2].review, true);
  deep.gates[0].iteration = 4;
  assert.throws(() => validate(doc), /다시 지정/);
  deep.rows.shift();
  assert.throws(() => validate(doc), /다시 지정/);
});
test("part end follows appended rows but cannot jump to a replacement occurrence", () => {
  const doc = initial(),
    c = doc.combos[0];
  c.gates = [{ name: "안내문 목록 끝", partId: c.partIds[0], partEnd: true }];
  doc.list[0].rows.push({ text: "extra", repeat: 1, rowId: "extra" });
  const copy = prepareImport(initial(), encode(doc, c.id));
  assert.equal(
    summary(plan(copy.merged, copy.combos[0]).items),
    "최대 22턴 · 검토 7턴 후 안내문 목록 끝",
  );
  doc.list[0].rows.at(-1).enabled = false;
  assert.equal(
    summary(plan(doc).items),
    "최대 21턴 · 검토 6턴 후 안내문 목록 끝",
  );
  c.partIds[0] = "replacement";
  assert.throws(() => validate(doc), /다시 지정/);
});

test("mixed legacy rows reserve later IDs without redirecting review gates", () => {
  const doc = initial(),
    p = doc.list[0];
  delete p.rows[0].rowId;
  p.rows[1].rowId = "r0";
  p.rows[2].rowId = "r0-1";
  p.rows[2].enabled = false;
  p.gates = [{ name: "second", rowId: "r0" }];
  const before = structuredClone(doc);
  validate(doc);
  const opened = withCombinations(doc);
  validate(opened);
  assert.deepEqual(doc, before);
  assert.deepEqual(withCombinations(structuredClone(doc)), opened);
  assert.deepEqual(withCombinations(opened), opened);
  const rows = opened.list[0].rows;
  assert.equal(new Set(rows.map((row) => row.rowId)).size, rows.length);
  assert.equal(rows[1].rowId, "r0");
  assert.equal(rows[2].rowId, "r0-1");
  const file = encode(doc, p.id);
  const imported = prepareImport(initial(), file);
  assert.deepEqual(
    imported.list[0].rows.map((row) => row.rowId),
    rows.map((row) => row.rowId),
  );
  assert.equal(
    summary(plan(imported.merged, imported.list[0]).items),
    "최대 5턴 · 검토 2턴 후 second",
  );
  p.rows[0].rowId = "r0";
  assert.throws(() => validate(doc), /중복/);
});

test("fixed first iteration remains selectable only for its occurrence after reducing repeats", () => {
  const doc = initial(),
    combo = doc.combos[0],
    list = doc.list[3];
  combo.parts = [list.id, list.id];
  list.rows[0].repeat = 1;
  const rowId = list.rows[0].rowId,
    partId = combo.partIds[1];
  combo.gates = [{ name: "first", partId, rowId, iteration: 1 }];
  validate(doc);
  assert.equal(showIterations({ ...list.rows[0], partId }, combo.gates), true);
  assert.equal(
    showIterations({ ...list.rows[0], partId: combo.partIds[0] }, combo.gates),
    false,
  );
  assert.equal(plan(doc, combo).items[11].review, true);
  combo.gates[0].iteration = 2;
  assert.equal(showIterations({ ...list.rows[0], partId }, combo.gates), false);
  assert.throws(() => validate(doc), /다시 지정/);
});

test("combined repeats preserve review identities and reject a missing fixed iteration", () => {
  const base = initial();
  const p = base.list[3];
  p.gates = [{ name: "end", rowId: p.rows[0].rowId }];
  const combo = base.combos[0];
  combo.gates = [
    {
      name: "fixed",
      rowId: p.rows[1].rowId,
      iteration: 2,
      partId: combo.partIds[1],
    },
  ];
  const left = structuredClone(base),
    right = structuredClone(base);
  left.list[3].rows[0].repeat = 4;
  right.list[3].rows[2].repeat = 3;
  for (const [a, b] of [
    [left, right],
    [right, left],
  ]) {
    const result = merge(compare(base, a, b), {});
    const reviews = plan(result).items.filter((x) => x.review);
    assert.deepEqual(
      reviews.map((x) => [x.reviewName, x.origin.row, x.origin.iteration]),
      [
        ["end", 1, 4],
        ["fixed", 2, 2],
      ],
    );
  }
  right.list[3].rows[1].repeat = 1;
  assert.throws(() => merge(compare(base, left, right), {}), /다시 지정/);
});

test("a final review has no approval until another turn follows it", () => {
  const base = initial();
  const first = base.list[0];
  const row = { ...first.rows[0], repeat: 2 };
  const preset = {
    ...first,
    rows: [row],
    gates: [{ name: "Route", rowId: row.rowId }],
  };
  const doc = { ...base, list: base.list.with(0, preset) };
  const catalog = createCatalog();
  const entries = catalog(doc).entries;
  const { items, name } = plan(doc, preset);
  let state = initialState({
    name,
    runId: "walk",
    pending: items,
    record: undefined,
    decision: undefined,
  });
  for (const item of items) {
    state = transition(state, { type: "reserve" });
    state = transition(state, { type: "completed", none: false });
  }
  assert.equal(state.reason, "");
  assert.equal(items[1].review, true);
  assert.equal(reviewAfter(items, 1), false);
  assert.equal(admission({ items }, false, 0).blocked, false);
  assert.equal(admission({ items }, false, 99).blocked, true);
  assert.equal(admission({ items }, true, 0).detail, "");
  assert.equal(summary(items), "최대 2턴 · 검토 없음");
  assert.equal(entries.get(preset.id).hasReview, false);
  assert.equal(nextReview(null, items), "다음 검토 없음");
  assert.equal(nextReview(items[1], []), "다음 검토 없음");
  const combined = plan(doc).items;
  assert.equal(entries.get(doc.combos[0].id).hasReview, true);
  assert.equal(reviewAfter(combined, 1), true);
  assert.equal(admission({ items: combined }, false, 0).blocked, true);
  assert.equal(admission({ items: combined }, true, 0).blocked, false);
  assert.match(summary(combined), /2턴 후 Route/);
  assert.match(nextReview(null, combined.slice(0, 3)), /Route/);
  assert.match(nextReview(items[1], [combined[2]]), /Route/);
  const earlier = { ...preset, gates: [{ ...preset.gates[0], iteration: 1 }] };
  assert.equal(
    catalog({ ...doc, list: doc.list.with(0, earlier) }).entries.get(preset.id)
      .hasReview,
    true,
  );
});

test("inline queue labels keep distinct titles and repeat context without duplicating the visible prompt", () => {
  const item = {
    origin: { row: 2, iteration: 4, part: 1 },
    task: { list: "Walk", title: "Invitation" },
    text: "Invitation",
  };
  assert.equal(taskLabel(item, true), "Walk · 2행 · 4회차");
  assert.equal(
    taskLabel({ ...item, text: "Longer text" }, true),
    "Walk · 2행 · Invitation · 4회차",
  );
  assert.equal(
    taskLabel({ ...item, task: { list: "Walk", title: "Walk · 2" } }, true),
    "Walk · 2행 · 4회차",
  );
  assert.equal(taskLabel(item), "Walk / 2행 / Invitation 4회차");
});
