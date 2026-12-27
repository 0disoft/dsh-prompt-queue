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

for (const action of ["stop", "change"]) {
  test(`disposing during pause never retargets a queued ${action} to a new run`, async (t) => {
    const paused = Promise.withResolvers();
    const calls = [];
    let runId = "a";
    const queue = watch(t, (doc) => {
      calls.push([doc.action, doc.runId]);
      if (doc.action === "pause") return paused.promise;
      return { runId, revision: runId === "a" ? 1 : 3, run: { active: true } };
    });
    await tick();
    const pause = queue.pause("s");
    const pending =
      action === "stop"
        ? queue.stop("s")
        : queue.change("s", 1, "edit", "edited");
    queue.dispose();
    runId = "b";
    paused.resolve({});
    assert.equal(await pause, true);
    assert.equal(await pending, false);
    assert.deepEqual(calls, [
      ["status", undefined],
      ["pause", "a"],
    ]);
  });
}

test("controls retain their run identity across deltas but change it on live replacement", async (t) => {
  const run = { active: true, sharedReview: true, name: "same list" };
  const responses = [
    { run, runId: "a", revision: 1, snapshot: "first" },
    {
      runId: "a",
      revision: 2,
      snapshot: "second",
      delta: { from: 1, base: "first", patch: { completed: 1 } },
    },
    { run, runId: "b", revision: 4, snapshot: "third" },
  ];
  const queue = watch(t, () => responses.shift());
  await tick();
  assert.equal(queue.get("s").runId, "a");
  t.mock.timers.tick(400);
  await tick();
  assert.equal(queue.get("s").completed, 1);
  assert.equal(queue.get("s").runId, "a");
  t.mock.timers.tick(400);
  await tick();
  assert.equal(queue.get("s").runId, "b");
});

test("a rejected edit cannot overwrite the replacement run's notice", async (t) => {
  let runId = "a";
  const edits = [];
  const queue = watch(t, (doc) => {
    if (doc.action === "change") {
      edits.push(doc.runId);
      runId = "b";
      throw Object.assign(Error("edit rejected"), { rejected: true });
    }
    const state = { runId, revision: runId === "a" ? 1 : 4, snapshot: runId };
    if (doc.snapshot === runId) return state;
    return {
      ...state,
      run: { active: true, sharedReview: true, notice: runId + " on hold" },
    };
  });
  await tick();
  assert.equal(await queue.change("s", 1, "edit", "updated"), false);
  assert.deepEqual(edits, ["a"]);
  assert.equal(queue.get("s").runId, "b");
  assert.equal(queue.get("s").notice, "b on hold");
  t.mock.timers.tick(400);
  await tick();
  assert.equal(queue.get("s").notice, "b on hold");
});

for (const replaced of [false, true]) {
  test(`pause during an edit follows only the original run (replaced: ${replaced})`, async (t) => {
    const delayed = Promise.withResolvers();
    const calls = [];
    let runId = "a", revision = 1;
    const queue = watch(t, (doc) => {
      if (doc.action === "status")
        return { runId, revision, run: { active: true } };
      calls.push([doc.action, doc.runId, doc.expectedRevision]);
      return doc.action === "change" ? delayed.promise : {};
    });
    await tick();
    const change = queue.change("s", 2, "down");
    const pause = queue.pause("s");
    assert.deepEqual(calls, [["change", "a", 1]]);
    if (replaced) runId = "b";
    revision++;
    delayed.resolve({});
    assert.equal(await change, true);
    assert.equal(await pause, !replaced);
    assert.deepEqual(calls, replaced
      ? [["change", "a", 1]]
      : [["change", "a", 1], ["pause", "a", 2]]);
  });
}

for (const action of ["edit", "insert"]) {
  for (const next of ["original", "replacement", undefined]) {
    test(`queued ${action} checks the review again before dispatch (${next ?? "approved"})`, async (t) => {
      const delayed = Promise.withResolvers();
      const calls = [];
      let gateId = "original";
      const queue = watch(t, async (doc) => {
        if (doc.action === "change") {
          calls.push(doc.payload.action);
          if (doc.payload.action === "batchUp") {
            await delayed.promise;
            throw Object.assign(Error("conflict"), { rejected: true });
          }
          return {};
        }
        return {
          runId: "a",
          revision: gateId === "original" ? 1 : 2,
          run: { active: true, sharedReview: true },
          gate: gateId ? { gateId } : null,
        };
      });
      await tick();
      const move = queue.change("s", 4, "batchUp");
      const apply = queue.change("s", action === "edit" ? 4 : undefined, action, "draft");
      gateId = next;
      delayed.resolve();
      assert.equal(await move, false);
      assert.equal(await apply, next === "original");
      assert.deepEqual(calls, next === "original" ? ["batchUp", action] : ["batchUp"]);
    });
  }
}

for (const update of ["edited", "resumed", "unchanged"]) {
  test(`manual draft rechecks the paused target after a queued change: ${update}`, async (t) => {
    const delayed = Promise.withResolvers();
    const writes = [];
    let refreshed = false;
    const queue = watch(t, (doc) => {
      if (doc.action === "change") {
        if (doc.payload.action === "down") return delayed.promise;
        writes.push(doc.payload);
        return {};
      }
      const text = refreshed && update === "edited" ? "remote" : "old";
      return {
        runId: "a",
        revision: refreshed ? 2 : 1,
        run: {
          active: true,
          sharedReview: true,
          reason: refreshed && update === "resumed" ? "" : "일시정지",
          pending: [{ key: 1, text }],
        },
      };
    });
    await tick();
    const move = queue.change("s", 1, "down");
    const insert = update === "resumed";
    const key = insert ? undefined : 1;
    const apply = queue.change("s", key, insert ? "insert" : "edit", "local", {
      runId: "a",
      key,
      original: insert ? undefined : "old",
    });
    refreshed = true;
    delayed.resolve({});
    await move;
    assert.equal(await apply, update === "unchanged");
    assert.deepEqual(
      writes,
      update === "unchanged" ? [{ key: 1, action: "edit", value: "local" }] : [],
    );
  });
}

test("a queued stop still follows a pause on the same live run", async (t) => {
  const calls = [];
  const queue = watch(t, (doc) => {
    calls.push([doc.action, doc.runId]);
    return { runId: "a", revision: 1, run: { active: true } };
  });
  await tick();
  const pause = queue.pause("s");
  const stop = queue.stop("s");
  assert.equal(await pause, true);
  assert.equal(await stop, true);
  assert.deepEqual(
    calls.filter(([action]) => action !== "status"),
    [
      ["pause", "a"],
      ["stop", "a"],
    ],
  );
});

for (const change of ["cleared", "replaced", "unchanged"]) {
  test(`a status poll during recovery inspection sees a ${change} checkpoint`, async (t) => {
    const late = Promise.withResolvers();
    const saved = { runId: "a", revision: 7, run: null };
    const record = { revision: 7, state: { runId: "a" }, result: "ready" };
    let polls = 0;
    const queue = watch(t, (doc) => {
      if (doc.action === "inspect") return late.promise;
      if (++polls === 1 || change === "unchanged") return saved;
      return { runId: change === "cleared" ? null : "b", revision: 8, run: null };
    });
    await tick();
    const inspection = queue.inspect("s");
    t.mock.timers.tick(400);
    await tick();
    assert.equal(polls, 2);
    late.resolve({ ...saved, record });
    if (change === "replaced")
      await assert.rejects(inspection, /실행 기록을 변경했습니다/);
    else assert.equal(await inspection, change === "cleared" ? null : record);
  });
}

test("disposing during inspection drops the recovery record and subscriber notification", async (t) => {
  const late = Promise.withResolvers();
  const queue = watch(t, (doc) =>
    doc.action === "inspect" ? late.promise : { run: null, revision: 1 },
  );
  await tick();
  let updates = 0;
  queue.subscribe("s", () => updates++);
  const inspection = queue.inspect("s");
  queue.dispose();
  late.resolve({ run: null, revision: 2, record: { revision: 2 } });
  assert.equal(await inspection, null);
  assert.equal(updates, 0);
});

for (const accepted of [true, false]) {
  test(`late refresh failure after disposal cannot notify pause listeners (accepted: ${accepted})`, async (t) => {
    const late = Promise.withResolvers();
    let reads = 0;
    const queue = watch(t, (doc) => {
      if (doc.action === "pause") {
        if (accepted) return {};
        throw Object.assign(Error("stale"), { rejected: true });
      }
      if (++reads === 1)
        return { runId: "a", revision: 1, run: { active: true } };
      if (accepted && reads === 2) throw Error("offline");
      return late.promise;
    });
    await tick();
    let updates = 0;
    queue.subscribe("s", () => updates++);
    const pause = queue.pause("s");
    await tick();
    assert.equal(reads, accepted ? 3 : 2);
    queue.dispose();
    late.reject(Error("offline"));
    assert.equal(await pause, accepted);
    assert.equal(updates, 0);
  });
}

test("a pending status response cannot notify listeners after disposal", async (t) => {
  const late = Promise.withResolvers();
  const queue = watch(t, () => late.promise);
  let updates = 0;
  queue.subscribe("s", () => updates++);
  queue.dispose();
  late.resolve({ runId: "a", revision: 1, run: { active: true } });
  await tick();
  assert.equal(updates, 0);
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

test("reopening a session polls immediately and ignores the previous watcher's late reply", async (t) => {
  const slow = Promise.withResolvers();
  const calls = [];
  const queue = watch(t, (doc) => {
    if (doc.session !== "other") return { run: null, revision: 0 };
    calls.push(doc.auto);
    if (calls.length === 1) return slow.promise;
    return { runId: "new", revision: 2, run: { name: "new", active: true } };
  });
  const close = queue.watchResume("other");
  close();
  const reopen = queue.watchResume("other");
  await tick();
  assert.deepEqual(calls, [true, true]);
  assert.equal(queue.get("other").name, "new");
  slow.resolve({ runId: "old", revision: 1, run: { name: "old", active: true } });
  await tick();
  assert.equal(queue.get("other").name, "new");
  t.mock.timers.tick(400);
  await tick();
  assert.deepEqual(calls, [true, true, false]);
  reopen();
});

test("a released watcher cannot publish a late status even before reopening", async (t) => {
  const slow = Promise.withResolvers();
  const queue = watch(t, (doc) =>
    doc.session === "other" ? slow.promise : { run: null, revision: 0 },
  );
  const close = queue.watchResume("other");
  close();
  slow.resolve({ runId: "old", revision: 1, run: { active: true } });
  await tick();
  assert.equal(queue.get("other"), undefined);
});
