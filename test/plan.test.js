import test from "node:test";
import assert from "node:assert/strict";
import { createCatalog, createPlanSelector } from "../src/catalog.js";
import { currentLanguage, setLanguage } from "../src/i18n.js";
import { compilePlan, expand } from "../src/presets.js";
import { createQueue } from "../src/runner.js";
import { initial, resolvePreset } from "../src/library.js";
import { encode, prepareImport } from "../src/transfer.js";

import { runRequest, measureRun, RUN_LIMIT, jsonBytes } from "../src/wire.js";
import { recoveryStore } from "../src/recovery.js";
const row = { text: "x".repeat(1677700), repeat: 5, earlyStop: true };
test("conditional instructions push a previously admissible 8 MiB plan over the limit", async () => {
  const preset = { name: "edge", rows: [row] };
  let calls = 0;
  const queue = createQueue(
    {
      retain() {
        calls++;
      },
    },
    {
      acquire() {
        calls++;
      },
    },
  );
  await queue.start("s", preset);
  assert.equal(calls, 0);
  assert.match(queue.get("s").status, /8 MiB/);
  assert.throws(() => expand(preset), /1행.*바이트/);
  const data = JSON.parse(encode(initial(), "minor"));
  data.list[0].rows = [row];
  assert.throws(() => prepareImport(initial(), JSON.stringify(data)), /8 MiB/);
});
const mix = '가😀"\\\n';
test("UTF-8 wire boundary includes escaped fields and the final envelope", () => {
  const fields = {
    action: "save",
    session: mix,
    owner: crypto.randomUUID(),
    state: { name: mix, text: mix },
  };
  const base = Buffer.byteLength(
    JSON.stringify({ operation: "run", ...fields }),
  );
  for (const delta of [-1, 0, 1]) {
    const payload = {
      ...fields,
      state: {
        ...fields.state,
        text: mix + "x".repeat(RUN_LIMIT - base + delta),
      },
    };
    if (delta > 0) assert.throws(() => runRequest(payload), /1바이트/);
    else
      assert.equal(
        Buffer.byteLength(JSON.stringify(runRequest(payload))),
        RUN_LIMIT + delta,
      );
  }
});

test("preflight is exact for its reserved checkpoint including multibyte text, review and keys", () => {
  const name = mix,
    session = "s",
    uuid = "0".repeat(36),
    max = Number.MAX_SAFE_INTEGER;
  const items = [
    { text: mix, review: true, group: 1 },
    { text: "x", review: false },
    { text: "emoji 😀", review: true },
  ];
  const measured = measureRun(name, items, session);
  const [current, ...pending] = items.map((item) => ({
    ...item,
    key: max,
    review: false,
  }));
  const state = {
    version: 1,
    prior: 100,
    phase: "prepared",
    autoResume: true,
    cause: "followed",
    runId: uuid,
    name,
    total: 100,
    completed: 100,
    skipped: 100,
    autoSkipped: 100,
    reason: "외부 입력 확인",
    pending,
    current,
    requestId: uuid,
    after: max,
  };
  assert.equal(
    measured,
    Buffer.byteLength(
      JSON.stringify({
        operation: "run",
        session,
        owner: uuid,
        action: "save",
        state,
        expectedRun: uuid,
        generation: max,
        revision: max,
      }),
    ),
  );
  for (const delta of [-1, 0, 1]) {
    const rows = items.slice();
    rows[2] = {
      ...rows[2],
      text: rows[2].text + "x".repeat(RUN_LIMIT - measured + delta),
    };
    if (delta === 1)
      assert.throws(() => measureRun(name, rows, session), /3턴.*1바이트/);
    else assert.equal(measureRun(name, rows, session), RUN_LIMIT + delta);
  }
});

test("a rejected final request releases the lock without sending a mutation", async () => {
  let writes = 0,
    unlocked = false;
  const store = recoveryStore(
    async (msg) => {
      if (msg.action !== "read") writes++;
      return { revision: 0, generation: 0 };
    },
    {
      request: async (_k, _opts, fn) => {
        await fn({});
        unlocked = true;
      },
    },
  );
  await assert.rejects(
    store.acquire("s", null, "start", { text: "x".repeat(RUN_LIMIT) }),
    /전송 직전/,
  );
  assert.equal(writes, 0);
  assert.equal(unlocked, true);
});

test("preview snapshots preserve origin, group and review without re-expanding edited text", () => {
  const doc = initial();
  doc.list[3].rows[0].earlyStop = true;
  const preset = resolvePreset(
    doc.combos[0],
    new Map(doc.library.map((x) => [x.id, x])),
    new Map(doc.list.map((p) => [p.id, p])),
  );
  const original = compilePlan(preset, { session: "s", reviews: [0, 5] });
  assert.equal(original.items.length, 21);
  assert.deepEqual(original.items[10].origin, {
    part: 2,
    row: 1,
    iteration: 5,
  });
  assert.equal(original.items[10].group, 7);
  const items = [...original.items];
  items[7] = {
    origin: items[7].origin,
    text: "{{step}} literal",
    detached: true,
  };
  const edited = compilePlan(
    { name: original.name, items },
    { session: "s", reviews: [5] },
  );
  assert.equal(edited.items[7].text, "{{step}} literal");
  assert.equal(edited.items[7].group, undefined);
  assert.equal(edited.items[5].review, true);
  assert.equal(edited.items[0].review, false);
  assert.equal(edited.items[6].text, original.items[6].text);
  assert.equal(compilePlan(edited, { session: "s" }), edited);
  assert.throws(() => {
    edited.items[0].text = "overwrite";
  });
  assert.equal(jsonBytes(mix), Buffer.byteLength(JSON.stringify(mix)));
});

test("variable replacement is measured after expansion even when a large template shrinks", () => {
  const plan = compilePlan(
    {
      name: "variables",
      rows: [{ text: "{{step}}".repeat(110000), step: 1, repeat: 10 }],
    },
    { session: "s" },
  );
  assert.ok(plan.bytes < RUN_LIMIT);
  assert.equal(plan.items[9].text.length, 110000);
});

test("named review preflight counts the larger paused envelope and all pending separators", () => {
  const waitingReview = mix.repeat(60),
    name = "paused",
    session = "s",
    uuid = "0".repeat(36),
    max = Number.MAX_SAFE_INTEGER;
  for (const count of [1, 2, 5]) {
    const items = Array.from({ length: count }, (_, i) => ({
      text: mix,
      key: i + 1,
      review: false,
    }));
    const packet = {
      operation: "run",
      session,
      owner: uuid,
      action: "save",
      expectedRun: uuid,
      generation: max,
      revision: max,
      state: {
        version: 1,
        prior: 100,
        phase: "paused",
        autoResume: true,
        cause: "followed",
        runId: uuid,
        name,
        total: 100,
        completed: 100,
        skipped: 100,
        autoSkipped: 100,
        reason: "검토 대기",
        waitingReview,
        pending: items,
      },
    };
    const expected = Buffer.byteLength(JSON.stringify(packet));
    const measure = () =>
      measureRun(name, items, session, undefined, undefined, waitingReview);
    assert.equal(measure(), expected);
    items[0].text += "x".repeat(RUN_LIMIT - expected);
    assert.equal(measure(), RUN_LIMIT);
    items[0].text += "x";
    assert.throws(measure, /1바이트/);
  }
});

test("editor reuses only the same plan and tracks source, session, language, reviews and preview", () => {
  const catalog = createCatalog(),
    select = createPlanSelector();
  const base = initial();
  const a = base.list[0];
  const changed = {
    ...a,
    rows: a.rows.with(0, { ...a.rows[0], repeat: 3, earlyStop: true }),
  };
  const doc = { ...base, list: base.list.with(0, changed) };
  const key = doc.combos[0].id;
  let data = catalog(doc);
  const pick = (session = "s", reviews, preview) =>
    select(
      data.entries.get(key),
      data.library,
      data.list,
      session,
      reviews,
      preview,
    );
  const language = currentLanguage();
  try {
    setLanguage("ko");
    const first = pick();
    assert.equal(pick(), first);
    const next = pick("different session");
    assert.notEqual(next, first);
    assert.notEqual(next.bytes, first.bytes);
    setLanguage("en");
    const en = pick("different session");
    assert.notEqual(en.items[0].text, next.items[0].text);
    const reviewed = pick("s", [1]);
    assert.ok(reviewed.items[1].review);
    assert.ok(!pick().items[1].review);
    const preview = en.items.with(0, {
      ...en.items[0],
      text: "One-off {{step}}",
    });
    assert.equal(
      pick("s", undefined, preview).items[0].text,
      "One-off {{step}}",
    );
    assert.equal(pick().items[0].text, en.items[0].text);
    for (const text of [
      "",
      "한글 👋",
      'Line\nquote"',
      "Very long ".repeat(3000),
    ]) {
      data = catalog({
        ...doc,
        library: doc.library.map((x) =>
          x.id === a.rows[0].ref ? { ...x, text } : x,
        ),
      });
      if (!text) {
        assert.throws(() => pick());
        continue;
      }
      const expected = compilePlan(
        resolvePreset(doc.combos[0], data.library, data.list),
        { session: "s" },
      );
      assert.deepEqual(pick(), expected);
    }
    data = catalog(doc);
    assert.deepEqual(
      pick(),
      compilePlan(resolvePreset(doc.combos[0], data.library, data.list), {
        session: "s",
      }),
    );
  } finally {
    setLanguage(language);
  }
});
