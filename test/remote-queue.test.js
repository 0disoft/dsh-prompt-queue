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

test("disposing with overlapping session watchers stops every status poll", async (t) => {
  const calls = [];
  const queue = watch(t, (doc) => {
    calls.push(doc.action);
    return { runId: "r", revision: 1, run: { active: true } };
  });
  const release = queue.watchResume("s");
  await tick();
  queue.dispose();
  release();
  t.mock.timers.tick(5000);
  await tick();
  assert.deepEqual(calls, ["status"]);
});

test("releasing the second watcher leaves one polling loop until the last release", async (t) => {
  let calls = 0;
  const queue = watch(t, () => {
    calls++;
    return { runId: "r", revision: 1, run: { active: true } };
  });
  await tick();
  const release = queue.watchResume("s");
  release();
  release();
  await tick();
  t.mock.timers.tick(400);
  await tick();
  assert.equal(calls, 2);
});

test("a late poll failure cannot overwrite a newer inspection or invalidate its snapshot", async (t) => {
  const late = Promise.withResolvers();
  const requests = [];
  const queue = watch(t, (doc) => {
    requests.push(doc);
    if (requests.length === 1) return late.promise;
    return {
      runId: "r",
      revision: 3,
      snapshot: "fresh",
      run: { active: true, notice: "Review required" },
    };
  });
  await queue.inspect("s");
  late.reject(Error("old timeout"));
  await tick();
  assert.equal(queue.get("s").notice, "Review required");
  t.mock.timers.tick(400);
  await tick();
  assert.equal(requests[2].snapshot, "fresh");
});
