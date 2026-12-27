import test from "node:test";
import assert from "node:assert/strict";
import { sourceUsage, compareTurns, detachDraft } from "../src/impact.js";
import { compilePlan } from "../src/presets.js";
import { resolvePreset, validate } from "../src/library.js";

function fixture() {
  const saved = { id: "s", title: "Walk", text: "Park" };
  const source = { ...saved, text: "Library" };
  const p = {
    id: "p",
    name: "Walk",
    rows: [
      { rowId: "off", ref: "s", enabled: false, repeat: 4 },
      { rowId: "intro", text: "Intro", repeat: 1 },
      { rowId: "place", ref: "s", repeat: 3, variables: true },
    ],
    gates: [{ rowId: "place", iteration: 2, name: "Check" }],
  };
  const disabled = { id: "d", name: "Disabled", rows: p.rows.slice(0, 2) };
  const combo = {
    id: "c",
    name: "Twice",
    parts: ["p", "p"],
    partIds: ["a", "b"],
    gates: [{ partId: "b", partEnd: true, name: "End" }],
  };
  const doc = {
    schema: 2,
    revision: "draft",
    library: [source],
    list: [p, disabled],
    combos: [combo],
  };
  const list = new Map(doc.list.map((x) => [x.id, x]));
  const library = new Map([[source.id, source]]);
  const compare = (preset, baseline = saved) =>
    compareTurns(preset, library, list, source, baseline, "session");
  return { doc, p, combo, disabled, source, saved, list, library, compare };
}

test("counts active links once, expands repeated parts and locates reviews at absolute turns", () => {
  const { doc, combo, disabled, compare } = fixture();
  validate(doc);
  const usage = sourceUsage(doc.list, doc.combos, "s");
  assert.equal(usage.direct, 1);
  assert.equal(usage.combined, 1);
  assert.equal(usage.entries.find((x) => x.preset === disabled).active, false);
  assert.equal(compare(disabled).count, 0);
  assert.deepEqual(compare(combo), {
    count: 6,
    conditional: false,
    positions: [
      {
        part: 1,
        row: 3,
        start: 2,
        end: 4,
        reviews: [{ turn: 3, name: "Check" }],
      },
      {
        part: 2,
        row: 3,
        start: 6,
        end: 8,
        reviews: [
          { turn: 7, name: "Check" },
          { turn: 8, name: "End" },
        ],
      },
    ],
  });
});

test("compares rendered text only and excludes unchanged iterations and title changes", () => {
  const { p, source, compare } = fixture();
  source.text = "Place {{step}}.{{repeat_index}}";
  assert.deepEqual(
    compare(p, { text: "Place 3.2" }).positions.map((x) => [x.start, x.end]),
    [
      [2, 2],
      [4, 4],
    ],
  );
  assert.equal(compare(p, { ...source, title: "Before" }).count, 0);
  assert.equal(compare(p, null).count, 3);
  p.rows[2].earlyStop = true;
  assert.equal(compare(p).conditional, true);
  p.rows[2].earlyStop = false;
  p.rows[1] = { ...p.rows[1], repeat: 3, earlyStop: true };
  assert.equal(compare(p).conditional, true);
});

test("enabling run inputs compares a plain saved source in lists and repeated parts", () => {
  const { doc, p, combo, source, saved, compare } = fixture();
  validate({ ...doc, library: [saved] });
  source.text = "Visit {{input.place}}";
  p.rows[2].inputs = true;
  validate(doc);
  assert.equal(compare(p).count, 3);
  assert.deepEqual(
    compare(combo).positions.map(({ start, end }) => [start, end]),
    [[2, 4], [6, 8]],
  );
  source.text = "Missing input";
  assert.throws(() => compare(p));
  assert.throws(() => compare(combo));
});

test("invalid drafts raise errors without poisoning later comparisons", () => {
  const { p, source, compare } = fixture();
  source.text = " ";
  assert.throws(() => compare(p));
  source.text = "New";
  p.rows[2].repeat = 1;
  assert.throws(() => compare(p));
  p.rows[2].repeat = 3;
  assert.equal(compare(p).count, 3);
});

test("detach keeps draft text in the row, restores only shared text, leaves a running plan untouched", () => {
  const { doc, p, source, saved, library, list, compare } = fixture();
  const running = compilePlan(resolvePreset(p, library, list));
  source.text = "Edited";
  source.title = "New name";
  assert.equal(compare(p).count, 3);
  const detached = detachDraft(doc, p, 2, source, saved);
  validate(detached);
  assert.deepEqual(detached.list[0].rows[2], {
    rowId: "place",
    text: "Edited",
    repeat: 3,
    variables: true,
  });
  assert.equal(detached.list[0].rows[0].ref, "s");
  assert.equal(detached.library[0].text, "Park");
  assert.equal(detached.library[0].title, "New name");
  assert.equal(detached.combos, doc.combos);
  assert.equal(p.rows[2].ref, "s");
  assert.equal(source.text, "Edited");
  assert.equal(running.items[1].text, "Library");
  assert.equal(detachDraft(doc, p, 2, source).library, doc.library);
});

import { createCatalog } from "../src/catalog.js";
import { changeImpact } from "../src/impact.js";
test("draft comparison counts repeat positions once per combination and shows moved reviews", () => {
  const { doc, saved, p } = fixture();
  const catalog = createCatalog();
  const before = catalog({ ...doc, library: [saved] });
  const after = catalog(doc);
  const rows = changeImpact(before, after, "s");
  assert.deepEqual(
    rows.map((r) => [r.id, r.changed, r.refs]),
    [
      ["p", 3, ["s"]],
      ["c", 6, ["s"]],
    ],
  );
  const edited = catalog({
    ...doc,
    list: [{ ...p, gates: [{ ...p.gates[0], iteration: 1 }] }, doc.list[1]],
  });
  const moved = changeImpact(after, edited, "s");
  assert.deepEqual(
    moved.map((r) => r.reviews),
    [
      [[3], [2]],
      [
        [3, 7, 8],
        [2, 6, 8],
      ],
    ],
  );
  assert.deepEqual(changeImpact(after, after, "s"), []);
  const added = changeImpact(
    catalog({ library: [], list: [], combos: [] }),
    after,
    "s",
  );
  assert.equal(added.find((r) => r.combo).changed, 8);
  assert.deepEqual(
    changeImpact(after, catalog({ ...doc, combos: [] }), "s").map((r) => [
      r.before,
      r.after,
    ]),
    [[8, 0]],
  );
});
