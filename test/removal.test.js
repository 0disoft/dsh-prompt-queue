import test from "node:test";
import assert from "node:assert/strict";
import { initial, validate, withCombinations } from "../src/library.js";
import { starterPacks } from "../src/starter.js";
import { exampleRemoval, listRemoval } from "../src/removal.js";
import { serializeProfile } from "../src/profile.js";
import { encode, prepareImport, stageExamples } from "../src/transfer.js";
import { beginEdits, editDocument, travel } from "../src/edits.js";

const reload = (doc) => withCombinations(JSON.parse(serializeProfile(doc)));

test("all locales: original and restored examples can be cleared, including conflicting automatic names", () => {
  const packs = starterPacks();
  assert.equal(packs.length, 6);
  for (const doc of packs) {
    const input = reload(stageExamples(doc, doc, "test").merged);
    const { next, removed } = exampleRemoval(input);
    assert.deepEqual(
      [removed.library.length, removed.list.length, removed.combos.length],
      [26, 8, 4],
    );
    assert.deepEqual(reload(next), {
      ...input,
      library: [],
      list: [],
      combos: [],
    });
    const edits = editDocument(beginEdits(input), next);
    assert.equal(edits.current.id, undefined);
    assert.deepEqual(travel(edits, "undo").current.doc, input);
  }
});

test("identical imported names and contents, user copies and standalone prompts are not examples", () => {
  const doc = initial();
  const empty = exampleRemoval(doc).next;
  const imported = prepareImport(
    empty,
    encode(doc, undefined, "test"),
    "test",
  ).merged;
  const mixed = stageExamples(imported, doc, "test").merged;
  assert.deepEqual(exampleRemoval(mixed).next, imported);
  const copy = { ...doc.list[0], name: "Saved copy", id: "copy" };
  const own = { ...doc.library[0], id: "standalone" };
  doc.library.push(own);
  doc.list.push(copy);
  const { next } = exampleRemoval(doc);
  validate(next);
  assert.deepEqual(next.list, [copy]);
  assert.deepEqual(next.library, [...doc.library.slice(0, 6), own]);
});

test("custom combos retain their lists, directly linked prompts, and disabled row references", () => {
  const doc = initial();
  const user = {
    id: "personal",
    name: "Saved",
    parts: ["minor", { ref: "major-0" }, "minor"],
    partIds: ["a", "b", "c"],
  };
  doc.combos.push(user);
  const list = {
    id: "other",
    name: "Other",
    rows: [
      { rowId: "a", ref: "review-0", enabled: false, repeat: 1 },
      { rowId: "b", text: "hi", repeat: 1 },
    ],
  };
  doc.list.push(list);
  const { next } = exampleRemoval(doc);
  assert.deepEqual(next.combos, [user]);
  assert.deepEqual(next.list, [doc.list[0], list]);
  assert.equal(next.library.length, 8);
  validate(next);
  assert.deepEqual(exampleRemoval(next).next, next);
});

test("custom data using legacy built-in IDs is never selected by ID alone", () => {
  const doc = initial();
  for (const source of doc.library) source.text += " custom";
  assert.deepEqual(exampleRemoval(doc).next, doc);
  const changed = initial();
  changed.list[2].rows[0].repeat = 2;
  changed.combos[0].name = "Edited";
  const result = exampleRemoval(changed).next;
  validate(result);
  assert.deepEqual(result.combos, [changed.combos[0]]);
  assert.deepEqual(result.list, [
    changed.list[0],
    changed.list[2],
    changed.list[3],
  ]);
});

test("unlink removes all occurrences and only their gates, cascade removes linked combos", () => {
  const doc = initial();
  const p = doc.combos[0];
  p.parts = ["minor", { ref: "step-1" }, "minor"];
  p.partIds = ["a", "b", "c"];
  p.gates = p.partIds.map((partId) => ({
    partId,
    name: partId,
    partEnd: true,
  }));
  const only = { id: "only", name: "Only", parts: ["minor"], partIds: ["x"] };
  doc.combos.push(only);
  validate(doc);
  const { affected, unlink, cascade } = listRemoval(doc, "minor");
  assert.deepEqual(
    affected.map((x) => [x.remaining, x.removed, x.reviews]),
    [
      [1, 2, 2],
      [0, 1, 0],
    ],
  );
  assert.deepEqual(unlink.combos[0], {
    ...p,
    parts: [{ ref: "step-1" }],
    partIds: ["b"],
    gates: [p.gates[1]],
  });
  assert.deepEqual(cascade.combos, [doc.combos[1]]);
  assert.equal(unlink.library, doc.library);
  assert.equal(cascade.library, doc.library);
  validate(unlink);
  validate(cascade);
  assert.equal(doc.combos.length, 3);
});

test("last list deletion keeps prompt-only combos and permits a prompt-only backup", () => {
  const doc = initial();
  doc.list = doc.list.slice(0, 1);
  doc.combos = [
    {
      name: "Direct",
      id: "direct",
      parts: [{ ref: "step-1" }],
      partIds: ["a"],
    },
  ];
  const next = listRemoval(doc, "minor").unlink;
  assert.equal(beginEdits(next).current.id, "direct");
  validate(next);
  const standalone = { ...next, combos: [] };
  const imported = prepareImport(
    exampleRemoval(initial()).next,
    encode(standalone, undefined, "test"),
    "test",
  );
  assert.equal(imported.library.length, standalone.library.length);
  assert.deepEqual(imported.list, []);
});
