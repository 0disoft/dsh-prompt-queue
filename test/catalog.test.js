import test from "node:test";
import assert from "node:assert/strict";
import { initial } from "../src/library.js";
import { createCatalog, search, groupMatches, stepExcerpt } from "../src/catalog.js";
import { encode } from "../src/transfer.js";

test("search includes child titles, normalizes Korean input and excludes bodies and preferences", () => {
  const doc = initial();
  doc.library[0] = {
    ...doc.library[0],
    title: "계획 Roadmap",
    text: "private body",
  };
  const { entries } = createCatalog()(doc);
  assert.deepEqual(search(entries, " 계획 ROAD ".normalize("NFD")), [
    "minor",
    "minor-full",
  ]);
  assert.deepEqual(search(entries, "private body"), []);
  assert.deepEqual(search(entries, "독서 모임"), ["major", "major-full"]);
  doc.pinned = ["never-transfer"];
  doc.recent = ["also-private"];
  assert.doesNotMatch(encode(doc), /never-transfer|also-private|pinned|recent/);
});
test("catalog invalidates only changed sources, lists and their dependent combinations", () => {
  const catalog = createCatalog(),
    doc = initial();
  const first = catalog(doc);
  const library = doc.library.with(0, { ...doc.library[0], title: "updated" });
  const second = catalog({ ...doc, library });
  for (const id of first.entries.keys()) {
    assert.equal(
      first.entries.get(id) === second.entries.get(id),
      !["minor", "minor-full"].includes(id),
    );
  }
  const list = doc.list.with(0, {
    ...doc.list[0],
    rows: doc.list[0].rows.slice(1),
  });
  const third = catalog({ ...doc, library, list });
  assert.equal(third.entries.get("minor-full").count, 20);
  assert.equal(
    third.entries.get("major-full"),
    second.entries.get("major-full"),
  );
  assert.deepEqual(search(third.entries, "updated"), []);
});

test("catalog resolves a shared list once per edit and keeps combo gates local", () => {
  const catalog = createCatalog();
  let reads = 0;
  const source = {
    id: "s",
    title: "shared",
    get text() {
      reads++;
      return "{{input.place}}";
    },
  };
  const doc = {
    library: [source],
    list: [
      {
        id: "l",
        name: "list",
        rows: [{ rowId: "r", ref: "s", repeat: 1, inputs: true }],
      },
    ],
    combos: Array.from({ length: 20 }, (_, i) => ({
      id: "c" + i,
      name: "combo " + i,
      parts: ["l", "l"],
      partIds: ["a", "b"],
      gates: i === 0 ? [{ name: "review", partId: "a", rowId: "r" }] : [],
    })),
  };
  const { entries } = catalog(doc);
  assert.equal(reads, 1);
  assert.equal(entries.get("c0").hasReview, true);
  assert.equal(entries.get("c1").hasReview, false);
  assert.equal(entries.get("c19").count, 2);
  const changed = catalog({
    ...doc,
    library: [{ id: "s", title: "shared", text: "missing input" }],
  });
  assert.equal(changed.entries.get("l").count, "—");
  assert.equal(changed.entries.get("c19").count, "—");
});

test("quick summary follows enabled rows, nested reviews and invalid edits", () => {
  const catalog = createCatalog();
  const doc = initial();
  const p = doc.list[0];
  const combo = doc.combos[0];
  const rows = p.rows.with(0, { ...p.rows[0], enabled: false });
  const changed = {
    ...p,
    rows,
    gates: [{ name: "Check", rowId: rows[1].rowId }],
  };
  const original = catalog(doc).entries;
  assert.equal(original.get(p.id).hasReview, false);
  const next = catalog({ ...doc, list: doc.list.with(0, changed) });
  for (const id of [p.id, combo.id]) {
    const entry = next.entries.get(id);
    assert.equal(entry.first, next.library.get(rows[1].ref).title);
    assert.equal(entry.count, original.get(id).count - 1);
    assert.equal(entry.hasReview, true);
  }
  const invalid = catalog({
    ...doc,
    list: doc.list.with(0, { ...changed, rows: [] }),
  });
  assert.equal(invalid.entries.get(combo.id).first, undefined);
  assert.equal(invalid.entries.get(combo.id).count, "—");
});

test("grouping keeps order and one match per visible ID after preference or query changes", () => {
  const { entries } = createCatalog()(initial());
  const prefs = {
    pinned: ["major", "missing", "minor"],
    recent: ["minor", "audit", "major", "audit"],
  };
  const all = groupMatches(entries, "", prefs);
  assert.deepEqual(all.pinned, ["major", "minor"]);
  assert.deepEqual(all.recent, ["audit"]);
  assert.deepEqual(all.ids, ["major", "minor", "audit", ...all.rest]);
  assert.equal(new Set(all.ids).size, entries.size);
  assert.deepEqual(groupMatches(entries, "공원 산책", prefs).ids, [
    "minor",
    "minor-full",
  ]);
  assert.deepEqual(groupMatches(entries, "", null).ids, [...entries.keys()]);
});

test("focused step excerpts never duplicate the middle or split surrogate pairs", () => {
  for (let length = 64; length <= 77; length++) {
    const text = "가".repeat(37) + "한 번" + "나".repeat(length - 40);
    assert.deepEqual(stepExcerpt(text), [text]);
  }
  const head = "가".repeat(48);
  const tail = "나".repeat(28);
  assert.deepEqual(stepExcerpt(head + "중간" + tail), [head, "…" + tail]);
  const left = head.slice(1), right = tail.slice(1);
  assert.deepEqual(stepExcerpt(left + "🌲중간🌲" + right), [left, "…" + right]);
});
