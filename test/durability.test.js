import { recoveryPreview, checkpoint } from "../src/state.js";
import { compilePlan } from "../src/presets.js";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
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
      const db = new DatabaseSync(join(dir, "runs-v2.sqlite"));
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

test("legacy names take precedence over starter lists on read and first save", async (t) => {
  const { dir, request } = await profile(t);
  await mkdir(dir, { recursive: true });
  const file = join(dir, "presets.json");
  const raw = JSON.stringify({
    revision: "old",
    list: [{ name: "공원 산책 안내", rows: [{ text: "custom", repeat: 3 }] }],
  });
  await writeFile(file, raw);
  const draft = await request(false);
  assert.deepEqual(await request(false), draft);
  assert.equal(await readFile(file, "utf8"), raw);
  assert.deepEqual(draft.list.map(({ id }) => id), ["major", "audit", "deep", "legacy-4"]);
  assert.deepEqual(draft.combos.map(({ id }) => id), ["major-full"]);
  const saved = await request(draft);
  assert.equal(saved.list.at(-1).name, "공원 산책 안내");
  const [row] = saved.list.at(-1).rows;
  assert.equal(row.repeat, 3);
  assert.equal(saved.library.find((source) => source.id === row.ref).text, "custom");
  assert.deepEqual(await request(false), saved);
  assert.equal(await readFile(join(dir, "presets.v1.backup.json"), "utf8"), raw);
});

for (const conflict of [false, true]) {
  test(
    "migration backup " +
      (conflict
        ? "conflict preserves both files and permits retry"
        : "from interrupted save is reusable"),
    async (t) => {
      const { dir, request } = await profile(t);
      await mkdir(dir, { recursive: true });
      const file = join(dir, "presets.json"),
        backup = join(dir, "presets.v1.backup.json");
      const text = "기존 지시\r\n\r\n두 번째 줄";
      const legacy = {
        revision: "old",
        list: [{ name: "사용자 목록", rows: [{ text, repeat: 3 }] }],
      };
      const raw = Buffer.from(JSON.stringify(legacy, null, 2) + "\r\n");
      const other = Buffer.from(
        JSON.stringify({
          ...legacy,
          list: [
            { name: "별도 목록", rows: [{ text: "다른 지시", repeat: 1 }] },
          ],
        }),
      );
      await writeFile(file, raw);
      await writeFile(backup, conflict ? other : raw);
      const draft = await request(false);
      assert.equal(draft.revision, "old");
      assert.equal(draft.schema, 2);
      const item = draft.list.at(-1);
      assert.equal(item.name, legacy.list[0].name);
      assert.equal(item.rows[0].repeat, 3);
      item.name = "변경된 목록";
      if (conflict) {
        await request(draft, 500);
        assert.deepEqual(await readFile(file), raw);
        assert.deepEqual(await readFile(backup), other);
        assert.equal((await request(false)).revision, "old");
        // Simulate the operator restoring the correct backup before retrying.
        await writeFile(backup, raw);
      }
      const saved = await request(draft);
      assert.notEqual(saved.revision, "old");
      assert.equal(saved.schema, 2);
      assert.deepEqual(saved.list.at(-1), item);
      assert.deepEqual(
        saved.library
          .filter(
            /** @param {{id:string}} source */ (source) =>
              source.id === item.rows[0].ref,
          )
          .map(/** @param {{text:string}} source */ (source) => source.text),
        [text],
      );
      assert.deepEqual(await request(false), saved);
      assert.deepEqual(await request(draft, 409), saved);
      assert.deepEqual(JSON.parse(await readFile(file, "utf8")), saved);
      assert.deepEqual(await readFile(backup), raw);
    },
  );
}

test("retention cap deletes older rows and disabling history preserves the live queue", async (t) => {
  const { dir, request } = await profile(t);
  const history = { operation: "history", action: "list" };
  await request({ ...history, action: "enable" });
  const db = new DatabaseSync(join(dir, "runs-v2.sqlite"), { readOnly: true });
  try {
    // Different queue lengths identify each summary without IDs or clock assumptions.
    const rows = db.prepare(
      "SELECT json_extract(body, '$.total') AS total FROM summaries ORDER BY rowid DESC",
    );
    const traces = db.prepare("SELECT count(*) AS count FROM active_steps");
    const expected = [];
    for (let total = 1; total <= 22; total++) {
      const message = start("session-" + total);
      message.state.total = total;
      message.state.pending = Array.from({ length: total }, (_, i) => ({
        key: i + 1,
        text: "step",
        review: false,
      }));
      const receipt = await request(message);
      await request({
        operation: "run",
        action: "clear",
        owner: message.owner,
        session: message.session,
        ...receipt,
      });
      expected.unshift(total);
      if (expected.length > 20) expected.pop();
      if (total >= 19) {
        assert.deepEqual(
          rows.all().map((row) => row.total),
          expected,
        );
        const saved = await request(history);
        assert.deepEqual(
          saved.items.map(
            /** @param {{total:number}} item */ (item) => item.total,
          ),
          expected,
        );
      }
    }
    const live = start("still-active");
    const receipt = await request(live);
    const read = { operation: "run", session: live.session, action: "read" };
    const before = await request(read);
    assert.equal(traces.get()?.count, 1);
    assert.deepEqual(await request({ ...history, action: "disable" }), {
      enabled: false,
      items: [],
    });
    assert.deepEqual(rows.all(), []);
    assert.equal(traces.get()?.count, 0);
    const after = await request(read);
    assert.deepEqual(after.state, before.state);
    assert.deepEqual(after.state, live.state);
    assert.equal(after.generation, before.generation);
    assert.equal(after.revision, before.revision);
    await request({ ...history, action: "enable" });
    await request({ ...read, action: "clear", owner: live.owner, ...receipt });
    assert.equal((await request(read)).state, null);
    assert.deepEqual(rows.all(), []);
    assert.deepEqual(await request(history), { enabled: true, items: [] });
  } finally {
    db.close();
  }
});

test("input values stay in recovery only until cleanup and never enter summaries", async (t) => {
  const { request } = await profile(t);
  const history = { operation: "history", action: "list" };
  await request({ ...history, action: "enable" });
  const payload = start();
  const value = "FOUNTAIN_123 {{input.place}}";
  const final = compilePlan(
    {
      name: "Walk",
      rows: [{ inputs: true, repeat: 1, text: "Meet at {{input.place}}" }],
    },
    { values: new Map([["place", value]]) },
  );
  payload.state.pending[0].text = final.items[0].text;
  const receipt = await request(payload);
  const read = { operation: "run", action: "read", session: "s" };
  assert.equal((await request(read)).state.pending[0].text, "Meet at " + value);
  await request({
    ...read,
    ...receipt,
    action: "clear",
    owner: "owner",
    expectedRun: "s",
  });
  assert.equal((await request(read)).state, null);
  const result = await request(history);
  assert.equal(result.items.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /FOUNTAIN_123/);
});

test("preview leaves durable state untouched and a late previous owner cannot overwrite the decision", async (t) => {
  const { request } = await profile(t);
  const msg = start();
  const [current] = msg.state.pending;
  msg.state = {
    ...msg.state,
    phase: "accepted",
    current: { ...current, review: true, reviewName: "Check" },
    requestId: "old-request",
    after: 5,
    total: 2,
    pending: [{ key: 2, text: "Saved {{input.place}}", review: false }],
  };
  const old = await request(msg);
  const read = { operation: "run", action: "read", session: "s" };
  const record = await request(read);
  const [done, skip] = recoveryPreview({ ...record, result: "unknown" });
  assert.deepEqual(await request(read), record);
  assert.equal(done.state.waitingReview, "Check");
  assert.equal(skip.state.pending[0].text, "Saved {{input.place}}");
  const claim = await request({
    ...read,
    ...old,
    action: "recover",
    expectedRun: "s",
    owner: "new",
  });
  await request({
    ...read,
    ...claim,
    action: "save",
    owner: "new",
    state: checkpoint(skip.state),
  });
  await request(
    {
      ...read,
      ...old,
      action: "save",
      owner: "owner",
      state: checkpoint(done.state),
    },
    409,
  );
  const restored = await request(read);
  assert.equal(restored.state.skipped, 1);
  assert.equal(restored.state.completed, 0);
  assert.equal(restored.state.waitingReview, "Check");
  assert.deepEqual(restored.state.pending, skip.state.pending);
});

test("disk profile and migration backup reads enforce the byte limit before use", async (t) => {
  const { dir, request } = await profile(t);
  await mkdir(dir, { recursive: true });
  const file = join(dir, "presets.json");
  const backup = join(dir, "presets.v1.backup.json");
  const legacy = JSON.stringify({
    revision: "old",
    list: [{ name: "Walk", rows: [{ text: "공원 산책", repeat: 1 }] }],
  });
  const exact =
    legacy + " ".repeat(2 * 1024 * 1024 - Buffer.byteLength(legacy));
  await writeFile(file, exact);
  const draft = await request(false);
  assert.equal(draft.revision, "old");
  const tooLarge = exact + " ";
  await writeFile(file, tooLarge);
  await request(false, 413);
  await request(draft, 413);
  assert.equal(await readFile(file, "utf8"), tooLarge);
  await writeFile(file, legacy);
  await writeFile(backup, tooLarge);
  await request(draft, 413);
  assert.equal(await readFile(file, "utf8"), legacy);
  assert.equal(await readFile(backup, "utf8"), tooLarge);
});
