import test from "node:test";
import assert from "node:assert/strict";
import { initial, resolvePreset, validate } from "../src/library.js";
import { compilePlan, describePlan, inputNames } from "../src/presets.js";
import { encode, encodeStructure, prepareImport } from "../src/transfer.js";
import { createCatalog, createPlanSelector } from "../src/catalog.js";

function example() {
  const doc = initial();
  const p = doc.list[0];
  p.rows = [
    {
      rowId: "a",
      text: "{{input.place}} / {{step}}.{{repeat_index}} / {{input.place}}",
      repeat: 2,
      inputs: true,
      variables: true,
    },
    {
      rowId: "b",
      text: "{{input.off}}",
      repeat: 1,
      enabled: false,
      inputs: true,
    },
    { rowId: "c", ref: doc.library[0].id, repeat: 1, inputs: true },
    { rowId: "d", text: "{{input.place}}", repeat: 1, variables: true },
  ];
  doc.library[0].text = "{{input.place}} {{input.시간}}";
  p.gates = [{ name: "Review", rowId: "a", iteration: 1 }];
  doc.combos[0].parts = [p.id, p.id];
  validate(doc);
  return doc;
}
test("active input names are shared across parts and substituted literally once", () => {
  const doc = example(),
    c = createCatalog()(doc),
    entry = c.entries.get(doc.combos[0].id);
  const raw = resolvePreset(entry.preset, c.library, c.list);
  const choose = createPlanSelector();
  const template = choose(entry, c.library, c.list, "s");
  assert.equal(entry.needsInputs, true);
  assert.deepEqual(template.inputKeys, ["place", "시간"]);
  assert.throws(() => compilePlan(template));
  assert.throws(() => compilePlan(raw));
  const place = "Park $& {{step}} {{repeat_index}} {{input.시간}}";
  const values = new Map([
    ["place", place],
    ["시간", "10:00"],
  ]);
  const final = compilePlan(raw, { values, session: "s" });
  const part = [
    place + " / 1.1 / " + place,
    place + " / 1.2 / " + place,
    place + " 10:00",
    "{{input.place}}",
  ];
  assert.deepEqual(
    final.items.map((x) => x.text),
    [...part, ...part],
  );
  assert.deepEqual(
    final.items.flatMap((x, i) => (x.review ? [i] : [])),
    [0, 4],
  );
  const preview = choose(entry, c.library, c.list, "s", undefined, final.items);
  assert.deepEqual(preview, final);
  assert.equal(choose(entry, c.library, c.list, "s"), template);
  values.set("place", "Another");
  assert.notEqual(
    compilePlan(raw, { values }).items[0].text,
    preview.items[0].text,
  );
  assert.doesNotMatch(encode(doc), /Park|10:00|Another/);
  assert.doesNotMatch(encodeStructure(doc), /input|place|Park|시간/);
});

test("v1 keeps literal tokens and v2 validates declarations without requesting values", () => {
  const doc = example();
  const file = encode(doc, doc.list[0].id);
  const data = JSON.parse(file);
  assert.equal(data.version, 2);
  const copy = prepareImport(initial(), file);
  const c = createCatalog()(copy.merged);
  assert.deepEqual(
    describePlan(resolvePreset(copy.list[0], c.library, c.list)).inputKeys,
    ["place", "시간"],
  );
  assert.equal(JSON.parse(encode(doc, doc.list[2].id)).version, 1);
  data.version = 1;
  assert.throws(() => prepareImport(doc, JSON.stringify(data)));
  for (const r of data.list[0].rows) delete r.inputs;
  const legacy = prepareImport(doc, JSON.stringify(data));
  const lc = createCatalog()(legacy.merged);
  const literal = compilePlan(
    resolvePreset(legacy.list[0], lc.library, lc.list),
  );
  assert.equal(
    literal.items[0].text,
    "{{input.place}} / 1.1 / {{input.place}}",
  );
  for (const flag of ["true", 1, null, {}]) {
    const bad = JSON.parse(file);
    bad.list[0].rows[0].inputs = flag;
    assert.throws(() => prepareImport(doc, JSON.stringify(bad)));
  }
});
test("malformed declarations and blank, missing or oversized replacements are blocked", () => {
  for (const key of ["", "2", "a.b", "place name", "a".repeat(65)])
    assert.throws(() => inputNames("{{input." + key + "}}"));
  assert.throws(() => inputNames("{{input.place}} {{input.bad"));
  const p = {
    name: "Walk",
    rows: [{ inputs: true, text: "{{input.x}}", repeat: 100 }],
  };
  for (const value of ["", "  ", undefined, 23])
    assert.throws(() => compilePlan(p, { values: new Map([["x", value]]) }));
  assert.throws(
    () => compilePlan(p, { values: new Map([["x", "한".repeat(30000)]]) }),
    /8 MiB/,
  );
  p.rows[0].text = "{{input.x}}".repeat(1000);
  assert.throws(
    () => compilePlan(p, { values: new Map([["x", "a".repeat(9000)]]) }),
    /8 MiB/,
  );
});

test("constant input rows expand once per preview without sharing values across runs", (t) => {
  const values = new Map([["place", "Park {{repeat_index}}"]]);
  const reads = t.mock.method(values, "get");
  const plan = {
    name: "Walk",
    rows: [
      {
        step: 2,
        text: "{{step}} {{input.place}}",
        repeat: 100,
        inputs: true,
        reviews: { 50: "Review" },
      },
    ],
  };
  const first = compilePlan(plan, { values });
  assert.equal(reads.mock.callCount(), 1);
  assert.equal(first.items.length, 100);
  for (const item of first.items)
    assert.equal(item.text, "2 Park {{repeat_index}}");
  assert.equal(first.items[49].reviewName, "Review");
  assert.equal(first.items[99].origin.iteration, 100);
  values.set("place", "Library");
  const second = compilePlan(plan, { values });
  assert.equal(reads.mock.callCount(), 2);
  assert.equal(second.items[0].text, "2 Library");
  assert.equal(first.items[0].text, "2 Park {{repeat_index}}");
});
