import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { executionHost } from "../src/execution-host.js";
import { validate } from "../src/library.js";
import { HOLD } from "../src/wire.js";

for (const version of ["0.28.0", "0.33.0"]) {
  const root = mkdtempSync(join(tmpdir(), "pq-cutover-"));
  let old, host;
  try {
    execFileSync("tar", [
      "-xf",
      resolve("0disoft-dsh-prompt-queue-" + version + ".tgz"),
      "-C",
      root,
    ]);
    const pkg = join(root, "package");
    const manifest = JSON.parse(
      readFileSync(join(pkg, "package.json"), "utf8"),
    );
    assert.equal(manifest.name, "@0disoft/dsh-prompt-queue");
    assert.equal(manifest.version, version);
    const { journal } = await import(
      pathToFileURL(join(pkg, "src/journal.js"))
    );
    const { initial } = await import(
      pathToFileURL(join(pkg, "src/library.js"))
    );
    const profile = join(root, "presets.json");
    const original = JSON.stringify(initial());
    writeFileSync(profile, original);
    validate(JSON.parse(original));
    const prefs = join(root, "preferences.sqlite");
    const db = new DatabaseSync(prefs);
    try {
      db.exec("CREATE TABLE entries(kind TEXT,id TEXT, UNIQUE(kind,id))");
      db.prepare("INSERT INTO entries VALUES(?,?)").run(
        "pin",
        JSON.parse(original).list[0].id,
      );
    } finally {
      db.close();
    }
    const prefBytes = readFileSync(prefs);
    old = journal(root);
    const history = { operation: "history", action: "list" };
    assert.ok(old.handle({ ...history, action: "enable" }).enabled);
    const pending = [
      { key: 3, text: "Test A", review: true, reviewName: "Check" },
      { key: 4, text: "Test A", review: false },
      { key: 5, text: "Test B", review: false },
    ];
    const state = {
      version: 1,
      name: "Fixture",
      runId: "old-" + version,
      total: 5,
      completed: 1,
      skipped: 1,
      prior: 1,
      reason: HOLD.review,
      waitingReview: "Check",
      phase: "paused",
      autoResume: true,
      pending,
    };
    const req = {
      action: "start",
      session: "s",
      owner: "old",
      generation: 0,
      revision: 0,
      state,
    };
    assert.equal(
      old.handle({
        ...req,
        session: "finished",
        state: {
          ...state,
          runId: "finished",
          completed: 0,
          skipped: 0,
          total: 3,
        },
      }).revision,
      1,
    );
    assert.equal(
      old.handle({
        ...req,
        session: "finished",
        generation: 1,
        revision: 1,
        action: "clear",
        result: "stop",
      }).revision,
      2,
    );
    const native = {
      operation: "native",
      session: "n",
      batchId: "legacy-receipt",
      texts: ["Example", "Example"],
    };
    const session = { snapshotEvents: () => [] };
    let inserts = 0;
    const agent = {
      id: "n",
      session,
      status: "idle",
      inbox: {
        nextTurn: [],
        splice(target, index, count, messages) {
          inserts++;
          this.nextTurn.splice(index, count, ...messages);
        },
      },
      wake() {},
    };
    const scope = {
      agents: new Map([["n", agent]]),
      sessions: new Map([["n", session]]),
    };
    if (version === "0.33.0") {
      assert.deepEqual(old.native(scope, native), { added: 2 });
      assert.equal(inserts, 1);
    }
    const summaries = old.handle(history).items;
    assert.equal(summaries.length, version === "0.33.0" ? 2 : 1);
    assert.equal(old.handle(req).revision, 1);
    old.close();
    old = null;
    const path = join(root, "runs.sqlite"),
      before = readFileSync(path);

    for (let i = 0; i < 2; i++) {
      host = executionHost(root, scope);
      assert.deepEqual(host.read("s").state, { ...state, autoResume: false });
      if (version === "0.33.0") {
        assert.deepEqual(await host.execute(native), { added: 2 });
        assert.equal(inserts, 1);
      }
      assert.deepEqual(host.history(history, scope), {
        enabled: true,
        items: summaries.map((x) => ({ ...x, legacy: true })),
      });
      host.close();
      host = null;
      assert.deepEqual(readFileSync(path), before);
      assert.deepEqual(readFileSync(prefs), prefBytes);
      assert.equal(readFileSync(profile, "utf8"), original);
    }
    old = journal(root);
    assert.deepEqual(old.handle({ action: "read", session: "s" }).state, state);
    old.close();
    old = null;
    host = executionHost(root, scope);
    assert.deepEqual(host.history({ ...history, action: "disable" }), {
      enabled: false,
      items: [],
    });
    host.close();
    host = null;
    old = journal(root);
    assert.deepEqual(old.handle(history), { enabled: false, items: [] });
    console.log(
      version,
      "presets, review, step order, progress, rollback, history and deletion passed",
    );
  } finally {
    host?.close();
    old?.close();
    rmSync(root, { recursive: true, force: true });
  }
}
