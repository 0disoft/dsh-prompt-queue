import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  baselineVersion,
  checks,
  hostRow,
  verifyWeb,
  requireCandidate,
} from "../scripts/host-checks.mjs";

test("the published DSH requirement has a minimum but no upper bound", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(manifest.engines.dsh, ">=" + baselineVersion);
});

test("nonstandard ranges and strict checks require a second host version", () => {
  assert.equal(requireCandidate(baselineVersion, false), false);
  assert.equal(requireCandidate(baselineVersion, true), true);
  assert.equal(requireCandidate(baselineVersion + " || 0.4.0", false), true);
  const engine = ">=" + baselineVersion;
  assert.equal(requireCandidate(engine, false), false);
  assert.equal(requireCandidate(engine, true), true);
  assert.equal(requireCandidate(">=0.2.0", false), true);
  const row = hostRow("candidate");
  row.version = baselineVersion;
  for (const key of checks) row[key] = "pass";
  assert.throws(() => verifyWeb(row, 0, true), /different candidate/);
  row.version = "0.4.0";
  verifyWeb(row, 0, true);
  assert.equal(row.desktop, "unverified");
});

test("a successful exit alone cannot certify a host", () => {
  const row = hostRow("baseline");
  row.version = baselineVersion;
  for (const key of checks) row[key] = "pass";
  verifyWeb(row, 0, false);
  for (const key of checks) {
    assert.throws(
      () => verifyWeb({ ...row, [key]: "not run" }, 0, false),
      /incomplete/,
    );
  }
  assert.throws(() => verifyWeb(row, 1, false), /failed/);
  assert.throws(
    () => verifyWeb({ ...row, version: "0.4.0" }, 0, false),
    /baseline/,
  );
});
