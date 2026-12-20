import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const pkg = JSON.parse(readFileSync("package.json"));
const tar = resolve("0disoft-dsh-prompt-queue-" + pkg.version + ".tgz");
const digest = () =>
  createHash("sha256").update(readFileSync(tar)).digest("hex");
const expected = digest();
const base =
  process.env.DSH_HOST_DIR ||
  join(process.env.LOCALAPPDATA || "", "Programs", "DeepSeek Harness");
const candidate = process.env.DSH_CANDIDATE_DIR;
console.log("Package SHA-256", expected);
for (const [role, dir] of [
  ["baseline", base],
  ["candidate", candidate],
]) {
  if (!dir) {
    console.log("Candidate host unverified (DSH_CANDIDATE_DIR unset)");
    continue;
  }
  if (
    role === "candidate" &&
    resolve(dir).toLowerCase() === resolve(base).toLowerCase()
  )
    throw Error("Candidate must be a separate installation");
  if (digest() !== expected) throw Error("Package changed between runs");
  const child = spawnSync(
    process.execPath,
    ["scripts/smoke.mjs", ...process.argv.slice(2)],
    {
      stdio: "inherit",
      windowsHide: true,
      env: { ...process.env, DSH_HOST_DIR: resolve(dir), PQ_HOST_ROLE: role },
    },
  );
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
  console.log(role, "passed");
}
