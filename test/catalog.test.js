import test from "node:test";
import assert from "node:assert/strict";
import { initial } from "../src/library.js";
import { createCatalog, search } from "../src/catalog.js";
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
