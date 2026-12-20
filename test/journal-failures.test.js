import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { journal } from "../src/journal.js";

/** @param {import("node:test").TestContext} t */
async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), "pq-journal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("journal closes its connection when preparing the run query fails", async (t) => {
  const dir = await directory(t);
  const path = join(dir, "runs.sqlite");
  const fixture = new DatabaseSync(path);
  fixture.exec("CREATE TABLE runs(session TEXT PRIMARY KEY)");
  fixture.close();
  const prepare = t.mock.method(DatabaseSync.prototype, "prepare");
  assert.throws(() => journal(dir), /no such column: generation/);
  const connection = prepare.mock.calls[0].this;
  assert.ok(connection instanceof DatabaseSync);
  try {
    assert.equal(connection.isOpen, false);
  } finally {
    if (connection.isOpen) connection.close();
    prepare.mock.restore();
  }
  const repair = new DatabaseSync(path);
  repair.exec("DROP TABLE runs");
  repair.close();
  const reopened = journal(dir);
  try {
    assert.deepEqual(
      reopened.handle({ operation: "history", action: "list" }),
      { enabled: false, items: [] },
    );
  } finally {
    reopened.close();
  }
});
