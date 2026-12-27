import test from "node:test";
import assert from "node:assert/strict";
import {
  beginEdits,
  editDocument,
  navigate,
  saveEdits,
  travel,
  editLimit,
  editBytes,
} from "../src/edits.js";
import { initial, removeSource, resolvePreset } from "../src/library.js";
import { compilePlan } from "../src/presets.js";
import { encode, prepareImport } from "../src/transfer.js";

test("a delayed settings save cannot reset a newer draft after remount", async () => {
  const base = initial();
  const renamed = (name) => ({
    ...base,
    list: base.list.with(0, { ...base.list[0], name }),
  });
  const first = renamed("A");
  const draft = { current: { base, doc: first } };
  const reply = Promise.withResolvers();
  const pending = saveEdits(() => reply.promise, first, draft, {});
  const second = renamed("B");
  draft.current = { base, doc: second };
  reply.resolve({ ...first, revision: "saved-a" });
  assert.equal(await pending, null);
  assert.equal(draft.current.doc, second);
  const saved = { ...second, revision: "saved-b" };
  const next = await saveEdits(async () => saved, second, draft, {});
  assert.equal(next.base, saved);
  assert.equal(next.current.doc, saved);
});

test("typing is grouped per field, navigation is free, new edits branch after undo", () => {
  const base = initial(),
    group = Symbol();
  let state = beginEdits(base);
  for (const name of ["A", "AB", "ABC"]) {
    state = editDocument(
      state,
      { ...base, list: base.list.with(0, { ...base.list[0], name }) },
      {},
      group,
    );
  }
  assert.equal(state.past.length, 1);
  const original = travel(state, "undo");
  assert.equal(original.current.doc, base);
  assert.equal(travel(original, "redo").current.doc.list[0].name, "ABC");
  const moved = navigate(original, { id: base.combos[0].id });
  assert.equal(moved.future.length, 1);
  const branch = editDocument(moved, { ...base, combos: base.combos.slice(1) });
  assert.equal(branch.current.id, base.list[0].id);
  assert.equal(travel(branch, "redo"), branch);
  assert.equal(travel(branch, "undo").current.id, base.combos[0].id);
});

test("deleting the last row selects its neighbour and restores stable row IDs on undo", () => {
  const base = initial(),
    p = base.list[0],
    rowId = p.rows.at(-1).rowId;
  const before = navigate(beginEdits(base), { rowId });
  const after = editDocument(before, {
    ...base,
    list: base.list.with(0, { ...p, rows: p.rows.slice(0, -1) }),
  });
  assert.equal(after.current.rowId, p.rows.at(-2).rowId);
  const undo = travel(after, "undo");
  assert.equal(undo.current.rowId, rowId);
  assert.equal(travel(undo, "redo").current, after.current);
  assert.equal(navigate(after, { rowId: null }).current.rowIndex, -1);
});

test("undo restores shared references and the source editor without changing an admitted plan", () => {
  const base = initial(),
    p = base.list[0],
    sourceId = p.rows[0].ref;
  const plan = compilePlan(
    resolvePreset(p, new Map(base.library.map((x) => [x.id, x]))),
  );
  const text = plan.items[0].text;
  const state = navigate(beginEdits(base), {
    rowId: p.rows[0].rowId,
    sourceId,
  });
  const removed = editDocument(state, removeSource(base, sourceId, ""));
  assert.equal(removed.current.sourceId, null);
  assert.equal(removed.current.doc.list[0].rows[0].text, text);
  const undo = travel(removed, "undo");
  assert.equal(undo.current.sourceId, sourceId);
  assert.equal(undo.current.doc.list[0].rows[0].ref, sourceId);
  const changed = editDocument(undo, {
    ...base,
    library: base.library.map((s) =>
      s.id === sourceId ? { ...s, text: "Different" } : s,
    ),
  });
  assert.equal(changed.future.length, 0);
  assert.equal(plan.items[0].text, text);
});

test("batch import is one edit and replacing the baseline drops both stacks", () => {
  const base = initial();
  const { merged } = prepareImport(base, encode(base));
  const added = editDocument(beginEdits(base), merged, {
    id: merged.list.at(-1).id,
  });
  const undo = travel(added, "undo");
  assert.equal(undo.current.doc, base);
  assert.equal(travel(undo, "redo").current.doc, merged);
  const saved = { ...base, revision: "another window" };
  const reset = beginEdits(saved, saved, added.current);
  assert.equal(reset.current.id, saved.list[0].id);
  assert.equal(travel(reset, "undo"), reset);
  assert.equal(travel(reset, "redo"), reset);
});

test("history caps count and combined UTF-8 bytes across undo and redo", () => {
  const base = initial();
  let s = beginEdits(base);
  for (let i = 0; i < 25; i++)
    s = editDocument(s, { ...base, revision: String(i) });
  assert.equal(s.past.length, editLimit);
  for (let i = 0; i < 20; i++) s = travel(s, "undo");
  assert.equal(s.current.doc.revision, "4");
  assert.equal(s.future.length, 20);
  const big = {
    ...base,
    library: [{ id: "s", title: "test", text: "가".repeat(500000) }],
  };
  s = beginEdits(big);
  for (let i = 0; i < 8; i++)
    s = editDocument(s, { ...big, revision: String(i) });
  assert.equal(s.past.length, 5);
  for (const direction of ["undo", "undo", "redo"]) {
    s = travel(s, direction);
    const frames = [...s.past, ...s.future];
    assert.equal(frames.length, 5);
    assert.ok(
      frames.reduce(
        (n, f) => n + Buffer.byteLength(JSON.stringify(f.current)),
        0,
      ) <= editBytes,
    );
  }
});
