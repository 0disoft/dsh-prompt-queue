import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
const root = mkdtempSync(join(tmpdir(), "pq-smoke-"));
const dir =
  process.env.DSH_HOST_DIR ||
  join(process.env.LOCALAPPDATA, "Programs", "DeepSeek Harness");
const exe = join(dir, "DeepSeek Harness.exe");
const runtime = join(dir, "resources/app.asar/dsh");
const entry = join(runtime, "node_modules/@deepseek-ai/dsh-desktop-host/lib");
async function probe(profile) {
  const home = join(root, profile);
  const profileDir = join(home, "profiles", profile);
  mkdirSync(profileDir, { recursive: true });
  if (profile === "desktop") {
    const manifest = JSON.parse(
      readFileSync(join(root, "web/profiles/web/package.json")),
    );
    manifest.dsh.profile.bundles.push("@deepseek-ai/dsh-desktop-host");
    writeFileSync(join(profileDir, "package.json"), JSON.stringify(manifest));
  }
  const result = join(home, "result.json");
  const env = {
    ...process.env,
    DSH_HOME: home,
    ELECTRON_RUN_AS_NODE: "1",
    USERPROFILE: home,
    HOME: home,
    DEEPSEEK_API_KEY: "test-only",
    PQ_REPORT: result,
    PQ_TURNS: profile === "web" ? "14" : "23",
  };
  writeFileSync(
    join(profileDir, "cordis.patch.yml"),
    "- insert:\n    - id: pq-fixture\n      name: ./fixture.mjs\n",
  );
  writeFileSync(
    join(profileDir, "fixture.mjs"),
    "export { apply } from " +
      JSON.stringify(
        pathToFileURL(resolve("scripts/host-agent-fixture.mjs")).href,
      ) +
      ";\n",
  );
  const args =
    profile === "web"
      ? [
          join(entry, "cli.js"),
          "web",
          "--no-open",
          "--host",
          "127.0.0.1",
          "--port",
          "0",
        ]
      : [
          join(entry, "index.js"),
          runtime,
          profileDir,
          join(dir, "resources/runtime/primary-runtime"),
        ];
  const child = spawn(exe, ["--expose-internals", ...args], {
    env,
    cwd: home,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let out = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (b) => (out += b));
  child.on("message", (m) => {
    if (m.type === "starting")
      child.send({
        type: "desktop-auth",
        secret: randomBytes(32).toString("base64url"),
      });
  });
  try {
    for (
      let i = 0;
      i < 1600 && !existsSync(result) && child.exitCode === null;
      i++
    )
      await sleep(100);
    if (!existsSync(result))
      throw Error(
        profile + ": " + out.replace(/https?:\S+/g, "[url]").slice(-1150),
      );
    const data = JSON.parse(readFileSync(result, "utf8"));
    console.log(profile, data);
    if (
      ![
        "completed",
        "hostRun",
        "external",
        "cancel",
        "disposed",
        "group",
      ].every((k) => data[k] === true) ||
      data.backgroundTurns !== Number(env.PQ_TURNS) ||
      data.error
    )
      process.exitCode = 1;
  } finally {
    if (child.exitCode === null) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
  }
}
try {
  for (const profile of ["web", "desktop"])
    try {
      await probe(profile);
    } catch (e) {
      console.error(e.message);
      process.exitCode = 1;
    }
} finally {
  await sleep(600);
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 500,
  });
}
