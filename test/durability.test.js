import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

// Use the real profile route in a separate process. SQLite assertions below
// use a second connection so they can only observe committed changes.
/** @param {import("node:test").TestContext} t */
async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), "pq-durability-"));
  const dir = join(root, "prompt-queue");
  const child = fork(
    new URL("./helpers/profile-host.js", import.meta.url),
    [root],
    { windowsHide: true, execArgv: [] },
  );
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.disconnect();
      await exit;
    }
    await rm(root, { recursive: true, force: true });
  });
  /** @param {object | false} payload */
  async function request(payload, expected = 200) {
    const reply = once(child, "message", {
      signal: AbortSignal.timeout(10000),
    });
    child.send(payload);
    const [response] = await reply;
    assert.equal(response.status, expected);
    return response.body;
  }
  return { dir, request };
}

function start(session = "s") {
  return {
    operation: "run",
    action: "start",
    session,
    owner: "owner",
    generation: 0,
    revision: 0,
    state: {
      name: "test",
      version: 1,
      runId: session,
      total: 1,
      completed: 0,
      skipped: 0,
      reason: "",
      phase: "ready",
      pending: [{ key: 1, text: "step", review: false }],
    },
  };
}

for (const action of ["clear", "discard"]) {
  test(
    "atomic " +
      action +
      " rolls back the run and summary together on SQLite failure",
    async (t) => {
      const { dir, request } = await profile(t);
      const history = { operation: "history", action: "list" };
      await request({ ...history, action: "enable" });
      const receipt = await request(start());
      const read = { operation: "run", action: "read", session: "s" };
      const before = await request(read);
      assert.deepEqual(before.state, start().state);
      const terminal = {
        ...read,
        ...receipt,
        action,
        owner: "owner",
        expectedRun: "s",
      };
      const db = new DatabaseSync(join(dir, "runs.sqlite"));
      try {
        const active = db.prepare("SELECT slot,trace FROM active_steps");
        const original = active.all();
        assert.equal(original.length, 1);
        // At this point in history.record the run was cleared and the summary inserted.
        db.exec(`CREATE TRIGGER reject_cleanup BEFORE DELETE ON active_steps
    WHEN EXISTS(SELECT 1 FROM summaries)
    BEGIN SELECT RAISE(ABORT,'simulated cleanup failure'); END`);
        await request(terminal, 500);
        assert.deepEqual(await request(read), before);
        assert.deepEqual(active.all(), original);
        assert.deepEqual((await request(history)).items, []);
        db.exec("DROP TRIGGER reject_cleanup");
        const committed = await request(terminal);
        assert.equal(committed.revision, receipt.revision + 1);
        assert.equal(
          committed.generation,
          receipt.generation + Number(action === "discard"),
        );
        assert.equal((await request(read)).state, null);
        assert.deepEqual(active.all(), []);
        const saved = await request(history);
        assert.equal(saved.items.length, 1);
        assert.equal(
          saved.items[0].end,
          action === "discard" ? "discarded" : "stopped",
        );
        await request(terminal, 409);
        assert.deepEqual(await request(history), saved);
      } finally {
        db.close();
      }
    },
  );
}
