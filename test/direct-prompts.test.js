import test from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  validate,
  resolvePreset,
  removeSource,
  identify,
} from "../src/library.js";
import { serializeProfile } from "../src/profile.js";
import { expand } from "../src/presets.js";
import { createCatalog, search } from "../src/catalog.js";
import { sourceUsage, compareTurns } from "../src/impact.js";
import {
  encode,
  encodeStructure,
  prepareImport,
  completeStructure,
  exportCounts,
} from "../src/transfer.js";

function fixture(parts) {
  const doc = identify(initial());
  doc.library.push({
    id: "minor",
    title: "Closing note",
    text: "Summarize the walk.",
  });
  doc.combos.push({
    id: "mixed",
    name: "Walk",
    parts,
    partIds: parts.map((_, i) => "a" + i),
    gates: [{ name: "Check", partId: "a0", rowId: "r0" }],
  });
  return doc;
}
const direct = { ref: "minor" };
function plan(doc) {
  const { library, list } = createCatalog()(doc);
  return resolvePreset(doc.combos.at(-1), library, list);
}
test("mixed combos preserve order, repeated occurrences, gates and existing profile records", () => {
  const doc = fixture([direct, "minor", direct]);
  validate(doc);
  const restored = identify(JSON.parse(serializeProfile(doc)));
  validate(restored);
  assert.deepEqual(restored.list, doc.list);
  assert.deepEqual(restored.combos, doc.combos);
  const items = expand(plan(restored));
  assert.equal(items.length, 8);
  assert.equal(items[0], "Summarize the walk.");
  assert.equal(items[7], items[0]);
  assert.deepEqual(
    items.slice(1, -1),
    expand(resolvePreset(doc.list[0], createCatalog()(doc).library)),
  );
  const catalog = createCatalog();
  const { entries } = catalog(doc);
  assert.ok(search(entries, "Closing note").includes("mixed"));
  const saved = doc.library.at(-1);
  const source = { ...saved, text: "Updated." };
  const changed = { ...doc, library: [...doc.library.slice(0, -1), source] };
  const next = catalog(changed);
  assert.notEqual(entries.get("mixed"), next.entries.get("mixed"));
  assert.equal(sourceUsage(doc.list, doc.combos, "minor").combined, 1);
  assert.equal(
    compareTurns(
      doc.combos.at(-1),
      next.library,
      next.list,
      source,
      saved,
      "test",
    ).count,
    2,
  );
  assert.throws(() => removeSource(doc, "minor"));
  const replaced = removeSource(doc, "minor", doc.library[0].id);
  validate(replaced);
  assert.deepEqual(replaced.combos.at(-1).parts, [
    { ref: doc.library[0].id },
    "minor",
    { ref: doc.library[0].id },
  ]);
});
test("prompt-only combo exports no unrelated list and remaps shared references on import", () => {
  const doc = fixture([direct, direct]);
  assert.deepEqual(exportCounts(doc, "mixed"), {
    lists: 0,
    combos: 1,
    bodies: 1,
  });
  const text = encode(doc, "mixed", "test");
  const result = prepareImport(doc, text, "test");
  assert.deepEqual(expand(plan(result.merged)), expand(plan(doc)));
  assert.notEqual(result.library[0].id, "minor");
  assert.deepEqual(
    result.combos[0].parts,
    Array(2).fill({ ref: result.library[0].id }),
  );
  const structure = encodeStructure(doc, "mixed");
  assert.doesNotMatch(structure, /Summarize|Closing note/);
  const staged = prepareImport(doc, structure, "test").structure;
  const filled = completeStructure(doc, staged, ["Different."], "test");
  assert.deepEqual(expand(plan(filled.merged)), ["Different.", "Different."]);
  for (const invalid of [
    { ref: "missing" },
    { ref: "minor", extra: true },
    null,
    42,
  ]) {
    assert.throws(() => validate(fixture([invalid])));
  }
});
