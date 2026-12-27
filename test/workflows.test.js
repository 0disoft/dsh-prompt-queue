import test from "node:test";
import { starterLists } from "../src/starter.js";
import { currentLanguage, setLanguage, languages } from "../src/i18n.js";
import assert from "node:assert/strict";
import {
  initial,
  resolvePreset,
  validate,
  withCombinations,
} from "../src/library.js";
import { compilePlan, expand } from "../src/presets.js";
import {
  encode,
  prepareImport,
  prepareFileImport,
  limit,
  encodeStructure,
  completeStructure,
  exportCounts,
} from "../src/transfer.js";

test("file import rejects corrupt bytes but preserves literal replacement characters and UTF-8 BOM files", async () => {
  const doc = initial();
  doc.library[0].text = "공원 � 안내";
  const json = encode(doc);
  const valid = new Blob(["\uFEFF", json]);
  const result = await prepareFileImport(doc, valid, "session");
  assert.equal(result.library[0].text, doc.library[0].text);

  const [head, tail] = json.split("�");
  const broken = new Blob([head, Uint8Array.of(0xff), tail]);
  assert.equal(await broken.text(), json);
  await assert.rejects(prepareFileImport(doc, broken, "session"), /UTF-8/);
  const oversized = new Blob([new Uint8Array(limit + 1)]);
  await assert.rejects(prepareFileImport(doc, oversized, "session"), /2 MiB/);
});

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

function markedDoc() {
  const s = "MARK_中文_공유",
    p = "MARK_सूची",
    a = "MARK_occurrence_a",
    b = "MARK_occurrence_b",
    r = "MARK_row";
  return {
    schema: 2,
    revision: "MARK_revision",
    library: [
      { id: s, title: "MARK_제목", text: "MARK_English" },
      { id: "MARK_unused", title: "MARK_title", text: "MARK_orphan" },
    ],
    list: [
      {
        id: p,
        name: "MARK_목록",
        rows: [
          { rowId: r, ref: s, repeat: 3, variables: true, earlyStop: true },
          { rowId: "MARK_off", text: "MARK_비활성", repeat: 4, enabled: false },
          { rowId: "MARK_direct", text: "MARK_español", repeat: 1 },
          { rowId: "MARK_again", ref: s, repeat: 1 },
        ],
        gates: [{ name: "MARK_français", rowId: r, iteration: 2 }],
      },
    ],
    combos: [
      {
        id: "MARK_combo",
        name: "MARK_조합",
        parts: [p, p],
        partIds: [a, b],
        gates: [
          { name: "MARK_end", partId: a, partEnd: true },
          { name: "MARK_check", partId: b, rowId: r, iteration: 1 },
        ],
      },
    ],
  };
}

test("structure export contains no user strings, even in disabled rows or review targets", () => {
  const doc = markedDoc();
  validate(doc);
  const before = structuredClone(doc);
  const file = encodeStructure(doc, doc.combos[0].id);
  assert.equal(file, encodeStructure(doc));
  assert.doesNotMatch(
    file,
    /MARK|text|title|name|rowId|partId|variables|earlyStop|revision/,
  );
  const data = JSON.parse(file);
  assert.deepEqual(data, {
    format: "dsh-prompt-queue-structure",
    version: 1,
    sources: 1,
    list: [
      {
        rows: [
          { ref: 0, repeat: 3 },
          { enabled: false, repeat: 4 },
          { repeat: 1 },
          { ref: 0, repeat: 1 },
        ],
        gates: [{ row: 0, iteration: 2 }],
      },
    ],
    combos: [
      {
        parts: [0, 0],
        gates: [
          { part: 0, partEnd: true },
          { part: 1, row: 0, iteration: 1 },
        ],
      },
    ],
  });
  assert.deepEqual(doc, before);
  assert.deepEqual(exportCounts(doc), { lists: 1, combos: 1, bodies: 4 });
  assert.deepEqual(exportCounts(doc, doc.list[0].id), {
    lists: 1,
    combos: 0,
    bodies: 3,
  });
  assert.equal(
    JSON.parse(encodeStructure(doc, doc.list[0].id)).combos.length,
    0,
  );
  assert.match(encode(doc), /MARK_비활성/);
});

test("structure import stages blanks, preserves repeated links, gates and disabled positions", () => {
  const doc = initial(),
    before = structuredClone(doc);
  const incoming = prepareImport(doc, encodeStructure(markedDoc()));
  assert.equal(incoming.merged, undefined);
  const { structure } = incoming;
  assert.equal(structure.labels.length, 3);
  for (const values of [
    [],
    ["A", " ", "B"],
    ["A", "B", null],
    ["A", "B", "C", "D"],
  ])
    assert.throws(() => completeStructure(doc, structure, values));
  const ready = completeStructure(doc, structure, ["{{step}}", "Off", "Walk"]);
  validate(ready.merged);
  assert.deepEqual(doc, before);
  assert.equal(ready.list[0].rows[1].text, "Off");
  assert.equal(ready.list[0].rows[1].enabled, false);
  assert.equal(ready.list[0].rows[0].ref, ready.list[0].rows[3].ref);
  const items = compilePlan(plan(ready.merged, ready.combos[0])).items;
  assert.deepEqual(
    items.map((x) => x.text),
    Array(2)
      .fill(["{{step}}", "{{step}}", "{{step}}", "Walk", "{{step}}"])
      .flat(),
  );
  assert.deepEqual(
    items.flatMap((x, i) => (x.review ? [i + 1] : [])),
    [2, 5, 6, 7],
  );
  assert.doesNotMatch(JSON.stringify(ready), /MARK/);
  assert.equal(
    encodeStructure(ready.merged, ready.combos[0].id),
    encodeStructure(markedDoc()),
  );
});

test("structure import refuses out-of-range indices, bad fields, invalid reviews and oversized plans", () => {
  const doc = initial(),
    file = encodeStructure(markedDoc());
  for (const mutate of [
    (d) => (d.version = 2),
    (d) => (d.sources = 2001),
    (d) => (d.sources = 2),
    (d) => (d.list[0].name = "forbidden"),
    (d) => (d.list[0].rows[1].text = "hidden"),
    (d) => (d.list[0].rows[0].ref = -1),
    (d) => (d.list[0].rows[0].repeat = "3"),
    (d) => (d.list[0].rows[0].enabled = null),
    (d) => (d.combos[0].parts[0] = 1),
    (d) => (d.combos[0].parts = Array(21).fill(0)),
    (d) => (d.combos[0].gates[0].part = 2),
    (d) => (d.combos[0].gates[0].row = 0),
    (d) => (d.list[0].gates[0].row = 1),
    (d) => (d.list[0].gates[0].iteration = 4),
    (d) => (d.list[0].gates[0].name = "leak"),
    (d) => (d.list[0].rows[2].earlyStop = true),
  ]) {
    const data = JSON.parse(file);
    mutate(data);
    assert.throws(
      () => prepareImport(doc, JSON.stringify(data)),
      String(mutate),
    );
  }
  const { structure } = prepareImport(doc, file);
  assert.throws(
    () =>
      completeStructure(doc, structure, ["x".repeat(limit), "off", "direct"]),
    /2 MiB/,
  );
  assert.throws(
    () =>
      completeStructure(doc, structure, ["x".repeat(1100000), "off", "direct"]),
    /8 MiB/,
  );
});

test("all translated starter packs yield identical structure without localized strings", (ctx) => {
  const language = currentLanguage();
  ctx.after(() => setLanguage(language));
  const expected = encodeStructure(initial());
  for (const locale of Object.keys(languages)) {
    setLanguage(locale);
    const doc = starterLists();
    const file = encodeStructure(doc);
    assert.equal(file, expected);
    const { structure } = prepareImport(doc, file);
    assert.equal(structure.labels.length, 13);
    const ready = completeStructure(
      doc,
      structure,
      structure.labels.map((_, i) => "Walk " + i),
    );
    assert.equal(ready.combos.length, 2);
    assert.equal(preview(ready.merged, ready.combos[0]).length, 21);
  }
});

import { createCatalog } from "../src/catalog.js";
import { changeImpact } from "../src/impact.js";
test("full and structure-only imports compare only new copies and link to their own sources", () => {
  const doc = initial();
  const structure = prepareImport(
    doc,
    encodeStructure(doc, "minor-full"),
  ).structure;
  const full = prepareImport(doc, encode(doc, "minor-full"));
  const filled = completeStructure(
    doc,
    structure,
    structure.labels.map((_, i) => "Example " + i),
  );
  for (const imported of [full, filled]) {
    const catalog = createCatalog();
    const changes = changeImpact(
      catalog(doc),
      catalog(imported.merged),
      "session",
    );
    assert.equal(changes.length, imported.list.length + imported.combos.length);
    const combo = changes.find((r) => r.combo);
    assert.equal(combo.changed, 21);
    assert.ok(combo.refs.length > 0);
    assert.ok(
      combo.refs.every((ref) => imported.library.some((s) => s.id === ref)),
    );
    assert.equal(JSON.stringify(changes).includes("Example "), false);
  }
});
