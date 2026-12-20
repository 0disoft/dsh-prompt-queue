import test from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  validate,
  resolvePreset,
  removeSource,
  move,
} from "../src/library.js";
import { defaults, expand } from "../src/presets.js";
function preview(doc, i) {
  return expand(
    resolvePreset(doc.list.at(i), new Map(doc.library.map((x) => [x.id, x]))),
  );
}

test("default workflow order and intentional sharing", () => {
  const doc = initial();
  assert.equal(doc.library.length, 13);
  defaults.forEach((p, i) => assert.deepEqual(preview(doc, i), expand(p)));
  const snapshot = preview(doc, 3);
  doc.library.find((x) => x.id === "review-0").text = "new";
  assert.deepEqual(snapshot, expand(defaults[3]));
  assert.deepEqual(preview(doc, 3).slice(0, 5), Array(5).fill("new"));
  assert.equal(preview(doc, 2)[0], "new");
});
test("legacy rows keep their original text, identity, sequence and repeats", () => {
  const text = "  '\\'\n\n**한글**\r\n";
  const old = {
    name: "old",
    rows: [
      { text, repeat: 3 },
      { text: "other", repeat: 1 },
      { text, repeat: 1 },
    ],
  };
  const doc = JSON.parse(
    JSON.stringify(initial({ revision: "v1", list: [old] })),
  );
  const rows = doc.list.at(-1).rows;
  assert.notEqual(rows[0].ref, rows[2].ref);
  assert.deepEqual(preview(doc, -1), expand(old));
});
test("deletion preserves independent copies or rewires all references", () => {
  const doc = initial();
  const detached = removeSource(doc, "review-0");
  validate(detached);
  for (const i of [2, 3])
    assert.deepEqual(preview(detached, i), preview(doc, i));
  detached.list[2].rows[0].text = "independent";
  assert.deepEqual(preview(detached, 3), preview(doc, 3));
  const replaced = removeSource(doc, "review-0", "review-1");
  validate(replaced);
  assert.deepEqual(
    preview(replaced, 3).slice(0, 7),
    Array(7).fill(preview(doc, 2)[1]),
  );
  assert.throws(() => removeSource(doc, "review-0", "review-0"));
});
test("reordering and toggles retain links, disabled rows are validated", () => {
  const doc = initial();
  const p = doc.list[3];
  const original = preview(doc, 3);
  p.rows = move(p.rows, 0, 1);
  p.rows[1].enabled = false;
  assert.deepEqual(preview(doc, 3), original.slice(5));
  p.rows[1].ref = "missing";
  assert.throws(() => validate(doc));
});
test("reject invalid documents and ambiguous links", () => {
  for (const change of [
    (d) => (d.schema = 3),
    (d) => (d.list[0].rows[0].text = "invalid"),
    (d) => (d.library[0].text = " "),
    (d) => (d.list[1].id = d.list[0].id),
    (d) => (d.list[1].name = d.list[0].name),
    (d) => d.list[0].rows.forEach((r) => (r.enabled = false)),
    (d) => (d.list[0].rows[0].repeat = 100),
  ]) {
    const doc = initial();
    change(doc);
    assert.throws(() => validate(doc));
  }
});
