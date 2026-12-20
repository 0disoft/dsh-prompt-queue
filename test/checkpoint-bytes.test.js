import assert from "node:assert/strict";
import test from "node:test";
import { checkpointBytes, RUN_LIMIT } from "../src/wire.js";

test("repeated checkpoint bodies are encoded once and counted at every occurrence", (t) => {
  const text = '한글🙂"\\\n\0\ud800'.repeat(2000);
  const pending = Array.from({ length: 99 }, (_, key) => ({
    key,
    text,
    review: false,
  }));
  const state = {
    pending,
    current: { key: 99, text, review: true },
    name: "검토",
  };
  const expected = Buffer.byteLength(JSON.stringify(state));
  const encode = t.mock.method(TextEncoder.prototype, "encode");
  const actual = checkpointBytes(state);
  let encoded = 0;
  for (const call of encode.mock.calls) {
    assert.ok(call.result);
    encoded += call.result.byteLength;
  }
  assert.equal(actual, expected);
  assert.ok(encoded > 0);
  assert.ok(encoded < expected / 50);
});

test("expanded checkpoint size matches JSON at the 8 MiB boundary", () => {
  const item = { key: 1, text: '가\n"🙂', review: true };
  for (const current of [undefined, null, item]) {
    const state = {
      pending: [
        { ...item, key: 2 },
        { ...item, key: 3, text: "" },
      ],
      current,
      reason: "대기",
    };
    const padding = RUN_LIMIT - Buffer.byteLength(JSON.stringify(state));
    for (const offset of [-1, 0, 1]) {
      state.pending[1].text = "x".repeat(padding + offset);
      assert.equal(checkpointBytes(state), RUN_LIMIT + offset);
    }
  }
});
