import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { remoteQueue } from "../src/remote-queue.js";

function watch(t, request, pending = () => false) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = new EventTarget();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const queue = remoteQueue(
    async (doc) => (doc.action === "detach" ? {} : request(doc)),
    { pending },
  );
  t.after(() => {
    queue.dispose();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  queue.watchResume("s");
  return queue;
}

test("reopen asks for automatic continuation on the first successful status after an outage", async (t) => {
  const attempts = [];
  watch(t, (doc) => {
    attempts.push([doc.action, doc.auto]);
    if (attempts.length === 1) throw Error("offline");
    return { runId: "saved", revision: 2, run: null };
  });
  await tick();
  t.mock.timers.tick(5000);
  await tick();
  t.mock.timers.tick(400);
  await tick();
  assert.deepEqual(attempts, [
    ["status", true],
    ["status", true],
    ["status", false],
  ]);
});

test("a pending native receipt prevents automatic recovery even after a failed first poll", async (t) => {
  const attempts = [];
  watch(
    t,
    (doc) => {
      attempts.push(doc.auto);
      if (attempts.length === 1) throw Error("offline");
      return { runId: "saved", revision: 2, run: null };
    },
    () => true,
  );
  await tick();
  t.mock.timers.tick(5000);
  await tick();
  assert.deepEqual(attempts, [false, false]);
});

test("reconnecting to an unchanged run restores the host notice after a poll error", async (t) => {
  let calls = 0;
  const queue = watch(t, (doc) => {
    if (++calls === 2) throw Error("offline");
    const state = { snapshot: "same", runId: "r", revision: 5 };
    if (doc.snapshot === "same") return state;
    return { ...state, run: { active: true, notice: "Review required" } };
  });
  await tick();
  assert.equal(queue.get("s").notice, "Review required");
  t.mock.timers.tick(400);
  await tick();
  assert.equal(queue.get("s").notice, "offline");
  t.mock.timers.tick(400);
  await tick();
  assert.equal(queue.get("s").notice, "Review required");
});
