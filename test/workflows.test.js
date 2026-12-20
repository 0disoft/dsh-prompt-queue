import test from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  resolvePreset,
  validate,
  withCombinations,
} from "../src/library.js";
import { expand } from "../src/presets.js";
import { encode, prepareImport, limit } from "../src/transfer.js";

function plan(doc, p) {
  const library = new Map(doc.library.map((x) => [x.id, x]));
  const list = new Map(doc.list.map((x) => [x.id, x]));
  return resolvePreset(p, library, list);
}
const preview = (doc, p) => expand(plan(doc, p));

test("both full cycles have exactly 21 turns and differ only in their opening invitation", () => {
  const doc = initial();
  const [minor, major] = doc.combos.map((p) => preview(doc, p));
  assert.equal(minor.length, 21);
  assert.notEqual(minor[0], major[0]);
  assert.deepEqual(minor.slice(1), major.slice(1));
  assert.deepEqual(
    minor.slice(6, 11),
    Array(5).fill(preview(doc, doc.list[2])[0]),
  );
  assert.deepEqual(
    minor,
    preview(doc, doc.list[0]).concat(preview(doc, doc.list[3])),
  );
  const saved = plan(doc, doc.combos[0]);
  doc.library.find((s) => s.id === "review-0").text = "next";
  assert.deepEqual(expand(saved), minor);
  assert.equal(preview(doc, doc.combos[0])[6], "next");
});

test("previous profiles seed compatible combinations only once and preserve user choices", () => {
  const doc = initial();
  delete doc.combos;
  const loaded = withCombinations(doc);
  assert.equal(loaded.combos.length, 2);
  loaded.combos = [];
  assert.deepEqual(withCombinations(loaded).combos, []);
  doc.list[0].name = "공원 산책 안내와 대안";
  assert.equal(withCombinations(doc).combos.length, 1);
  doc.list = doc.list.filter((x) => x.id !== "deep");
  assert.equal(withCombinations(doc).combos.length, 0);
});

test("variables are opt-in per row, indexed locally, and not interpreted recursively", () => {
  const doc = initial();
  const text = " {{step}}.{{repeat_index}} {{step}} / {{custom}}\n";
  doc.list[0].rows = [
    { text, repeat: 2 },
    { enabled: false, text, repeat: 1 },
    { text, variables: true, repeat: 2 },
  ];
  doc.combos[0].parts = ["minor", "minor"];
  const half = [text, text, " 3.1 3 / {{custom}}\n", " 3.2 3 / {{custom}}\n"];
  assert.deepEqual(preview(doc, doc.combos[0]), [...half, ...half]);
  const copy = prepareImport(initial(), encode(doc, "minor-full"));
  assert.deepEqual(preview(copy.merged, copy.combos[0]), [...half, ...half]);
});

test("portable JSON excludes run metadata, preserves shared refs, and stages conflicts as separate copies", () => {
  const doc = initial();
  doc.sessionId = "never-export";
  doc.library[0].path = "never-export";
  doc.list[0].rows[0].requestId = "never-export";
  const file = encode(doc);
  assert.doesNotMatch(file, /never-export|revision|runId/);
  const before = structuredClone(doc);
  const copy = prepareImport(doc, file);
  assert.deepEqual(doc, before);
  assert.equal(copy.conflicts.length, 6);
  assert.equal(copy.list[2].rows[0].ref, copy.list[3].rows[0].ref);
  assert.notEqual(copy.list[2].rows[0].ref, doc.list[2].rows[0].ref);
  for (const [i, p] of copy.combos.entries())
    assert.deepEqual(preview(copy.merged, p), preview(doc, doc.combos[i]));
  const selected = JSON.parse(encode(doc, "minor-full"));
  assert.equal(selected.list.length, 2);
  assert.equal(selected.combos.length, 1);
  assert.equal(selected.library.length, 12);
});

test("malformed JSON, unsupported versions, cycles, missing references and excessive runs are rejected", () => {
  const doc = initial();
  const file = encode(doc);
  for (const mutate of [
    (x) => (x.version = 2),
    (x) => (x.sessionId = "s"),
    (x) => (x.combos[0].parts[0] = x.combos[0].id),
    (x) => (x.combos[0].parts[0] = "missing"),
    (x) => (x.combos[0].parts = Array(17).fill(x.list[0].id)),
    (x) => (x.list[0].rows[0].variables = "true"),
    (x) => (x.list[0].rows[0].ref = "bad"),
    (x) => (x.list[0].rows[0].repeat = 101),
    (x) => (x.list[0].id = x.list[1].id),
    (x) => (x.combos[0].parts = []),
    (x) => (x.list[0].rows[0].command = "run"),
  ]) {
    const data = JSON.parse(file);
    mutate(data);
    assert.throws(() => prepareImport(doc, JSON.stringify(data)));
  }
  assert.throws(() => prepareImport(doc, "{"));
  assert.throws(() => prepareImport(doc, " ".repeat(limit + 1)));
  doc.combos[0].parts = ["minor-full"];
  assert.throws(() => validate(doc));
});
test("small input referencing oversized expanded text is rejected before import", () => {
  const doc = initial();
  const data = JSON.parse(encode(doc, "minor"));
  data.library[0].text = "한".repeat(40000);
  data.list[0].rows[0].repeat = 90;
  assert.throws(() => prepareImport(doc, JSON.stringify(data)), /8 MiB/);
});
test("conditional repeats are explicit, bounded and survive transfer and combinations", () => {
  const doc = initial();
  const row = doc.list[3].rows[0];
  const text = preview(doc, doc.combos[0])[6];
  assert.doesNotMatch(text, /pq_result/);
  row.earlyStop = true;
  assert.match(preview(doc, doc.combos[0])[6], /pq_result/);
  const copy = prepareImport(initial(), encode(doc, "minor-full"));
  assert.deepEqual(
    preview(copy.merged, copy.combos[0]),
    preview(doc, doc.combos[0]),
  );
  for (const repeat of [1, 2, 6]) {
    row.repeat = repeat;
    assert.throws(() => validate(doc));
  }
});

test("import preflight reserves the next stored revision at the 2 MiB boundary", () => {
  const doc = initial();
  const data = JSON.parse(encode(doc, "minor"));
  const incoming = () => prepareImport(doc, JSON.stringify(data));
  const base = Buffer.byteLength(
    JSON.stringify({ ...incoming().merged, revision: "0".repeat(36) }),
  );
  data.library[0].text += "x".repeat(2 * 1024 * 1024 - base);
  assert.ok(incoming().merged);
  data.library[0].text += "x";
  assert.throws(incoming, /2 MiB/);
});
