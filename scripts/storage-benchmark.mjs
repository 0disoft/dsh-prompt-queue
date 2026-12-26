import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { createQueue } from "../src/runner.js";
import { initial, resolvePreset } from "../src/library.js";
import { recoveryStore } from "../src/recovery.js";
import { journal } from "../src/journal.js";

function observable(value) {
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    notify() {
      for (const fn of listeners) fn();
    },
  };
}
const doc = initial(),
  lib = new Map(doc.library.map((p) => [p.id, p])),
  list = new Map(doc.list.map((p) => [p.id, p]));
const dir = mkdtempSync(join(tmpdir(), "pq-size-"));
const db = journal(dir);
try {
  for (const [count, plan] of [
    [15, resolvePreset(doc.list[3], lib)],
    [21, resolvePreset(doc.combos[0], lib, list)],
    [100, { name: "hundred", rows: [{ text: "test", repeat: 100 }] }],
  ]) {
    const snap = { running: false, pendingSubmissions: [], openState: "open" },
      entries = [],
      session = observable(snap),
      eventSource = observable({ entries }),
      inbox = observable({});
    let n = 0,
      writes = 0,
      wire = 0;
    const push = (type, data) => {
      entries.push({
        type: "event",
        event: { type, data, seq: entries.length },
      });
      eventSource.notify();
    };
    session.projections = { faceOf: () => inbox };
    session.cancel = async () => ({ ok: false });
    session.beginSubmission = () => ({
      abandon() {},
      requestId: crypto.randomUUID(),
    });
    session.prompt = async (a, b, c, rpcId) => {
      const turn = ++n;
      setImmediate(() => {
        snap.running = true;
        push("turn/start", { turn });
        push("user/message", { source: { kind: "user", rpcId } });
        push("turn/end", { turn, reason: { kind: "completed" } });
        snap.running = false;
        session.notify();
      });
      return { ok: true };
    };
    const store = recoveryStore(
      async (msg) => {
        const body = JSON.stringify(msg);
        if (msg.action !== "read") {
          writes++;
          wire += Buffer.byteLength(body);
        }
        const result = db.handle(JSON.parse(body));
        assert.ok(!result.error, String(result.error));
        return result;
      },
      { request: async (k, o, fn) => fn({}) },
    );
    const q = createQueue(
      {
        retain: () => ({
          ready: Promise.resolve({ sessionId: "test", session, eventSource }),
          release() {},
        }),
      },
      store,
    );
    await q.start("test", plan);
    assert.equal(q.get("test").status, "완료");
    assert.equal(n, count);
    console.log({ count, writes, wire });
    if (count === 21) {
      assert.ok(wire <= 699209, `Storage budget exceeded: ${wire}`);
      assert.ok(wire <= 27587 * 1.1, "21-turn payload grew by more than 10%");
    }
    if (count === 100)
      assert.ok(writes <= 302, "Unexpected intermediate writes");
  }
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
