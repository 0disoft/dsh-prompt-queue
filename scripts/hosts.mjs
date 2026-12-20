import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";
import {
  readFileSync,
  realpathSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { hostRow, verifyWeb, requireCandidate } from "./host-checks.mjs";

const pkg = JSON.parse(readFileSync("package.json"));
const tar = resolve("0disoft-dsh-prompt-queue-" + pkg.version + ".tgz");
const digest = () =>
  createHash("sha256").update(readFileSync(tar)).digest("hex");
const expected = digest();
const base =
  process.env.DSH_HOST_DIR ||
  join(process.env.LOCALAPPDATA || "", "Programs", "DeepSeek Harness");
const candidate = process.env.DSH_CANDIDATE_DIR;
const required = requireCandidate(
  pkg.engines.dsh,
  process.argv.includes("--require-candidate"),
);
const rows = [hostRow("baseline"), hostRow("candidate")];
const temp = mkdtempSync(join(tmpdir(), "pq-checks-"));
const executable = (dir) =>
  realpathSync(join(dir, "DeepSeek Harness.exe")).toLowerCase();
console.log("Package SHA-256", expected);
try {
  if (!candidate && required)
    throw Error(
      "A separate DSH_CANDIDATE_DIR is required to verify expanded support",
    );
  if (candidate && executable(candidate) === executable(base))
    throw Error("Candidate must be a separate installation");
  for (const row of rows) {
    const dir = row.role === "baseline" ? base : candidate;
    if (!dir) {
      console.log("Candidate host unverified (DSH_CANDIDATE_DIR unset)");
      continue;
    }
    if (digest() !== expected) throw Error("Package changed between runs");
    const report = join(temp, row.role + ".json");
    writeFileSync(report, JSON.stringify(row));
    const child = spawnSync(
      process.execPath,
      ["scripts/smoke.mjs", ...process.argv.slice(2)],
      {
        stdio: "inherit",
        windowsHide: true,
        env: {
          ...process.env,
          DSH_HOST_DIR: resolve(dir),
          PQ_HOST_ROLE: row.role,
          PQ_CHECK_FILE: report,
        },
      },
    );
    Object.assign(row, JSON.parse(readFileSync(report)));
    row.web = "failed";
    if (child.error) throw child.error;
    if (digest() !== expected) throw Error("Package changed during host check");
    verifyWeb(row, child.status, required);
    row.web = "pass";
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
  console.table(rows);
  writeFileSync(
    "dist/host-checks.json",
    JSON.stringify(
      {
        package: pkg.version,
        sha256: expected,
        required,
        passed: !process.exitCode,
        rows,
      },
      null,
      2,
    ) + "\n",
  );
}
