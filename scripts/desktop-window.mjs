import { _electron } from "playwright-core";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  copyFileSync,
  renameSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
const dir =
  process.env.DSH_HOST_DIR ||
  join(process.env.LOCALAPPDATA, "Programs", "DeepSeek Harness");
const executablePath = join(dir, "DeepSeek Harness.exe");
const root = mkdtempSync(join(tmpdir(), "pq-smoke-desktop-"));
const user = join(root, "user");
const env = {
  ...process.env,
  USERPROFILE: root,
  HOME: root,
  DSH_HOME: join(root, "dsh"),
  DEEPSEEK_API_KEY: "test-only",
  PQ_SECOND_AGENT: join(root, "extra-session"),
  APPDATA: join(root, "roaming"),
  LOCALAPPDATA: join(root, "local"),
};
let app;
try {
  for (const path of [user, env.LOCALAPPDATA, env.APPDATA]) mkdirSync(path);
  writeFileSync(join(user, "background-close-confirmed"), "1");
  execFileSync(
    executablePath,
    [
      "--expose-internals",
      join(
        dir,
        "resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js",
      ),
      "plugin",
      "--profile",
      "web",
      "add",
      resolve(
        "0disoft-dsh-prompt-queue-" +
          JSON.parse(readFileSync("package.json", "utf8")).version +
          ".tgz",
      ),
    ],
    {
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      cwd: root,
      windowsHide: true,
      timeout: 90000,
    },
  );
  const profile = join(env.DSH_HOME, "profiles/desktop");
  renameSync(join(env.DSH_HOME, "profiles/web"), profile);
  const manifest = JSON.parse(readFileSync(join(profile, "package.json")));
  manifest.dsh.profile.bundles.push("@deepseek-ai/dsh-desktop-host");
  writeFileSync(join(profile, "package.json"), JSON.stringify(manifest));
  copyFileSync("scripts/fixture.mjs", join(profile, "fixture.mjs"));
  writeFileSync(
    join(profile, "cordis.patch.yml"),
    "- insert:\n    - id: pq-fixture\n      name: ./fixture.mjs\n",
  );
  app = await _electron.launch({
    executablePath,
    args: ["--user-data-dir=" + user],
    cwd: root,
    env,
    timeout: 20000,
  });
  if (
    !(await app.evaluate(
      ({ app }, user) => app.getPath("userData") === user,
      user,
    ))
  )
    throw Error("Unexpected Electron profile");
  let page;
  for (let i = 0; i < 300; i++) {
    page = app.windows().find((p) => p.url().startsWith("dsh-app:"));
    if (page) break;
    await sleep(100);
  }
  if (!page) throw Error("Desktop application window unavailable");
  // The desktop shell also uses dsh-app: while the host is still starting.
  const ready = async () =>
    page.waitForFunction(
      async () => {
        try {
          const r = await fetch("./prompt-queue/v2/commands", {
            headers: { "X-Prompt-Queue": "2" },
          });
          return r.ok && (await r.json()).background === true;
        } catch {
          return false;
        }
      },
      undefined,
      { polling: 250, timeout: 30000 },
    );
  await ready();
  // The host can answer protocol discovery before the desktop has entered its workspace.
  await page
    .getByText("New Session", { exact: true })
    .first()
    .waitFor({ timeout: 30000 });
  writeFileSync(env.PQ_SECOND_AGENT + ".request", "1");
  for (let i = 0; i < 100 && !existsSync(env.PQ_SECOND_AGENT); i++)
    await sleep(100);
  const session = readFileSync(env.PQ_SECOND_AGENT, "utf8");
  const cmd = (action, extra = {}) =>
    page.evaluate(
      async (doc) => {
        const res = await fetch("./prompt-queue/v2/commands", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Prompt-Queue": "2",
          },
          body: JSON.stringify(doc),
        });
        if (!res.ok)
          throw Error(
            doc.action +
              " HTTP " +
              res.status +
              " (" +
              res.headers.get("content-type") +
              ")",
          );
        return res.json();
      },
      {
        operation: "command",
        action,
        clientId: "desktop-check",
        session,
        sync: true,
        ...extra,
      },
    );
  for (const turns of [14, 23]) {
    const before = await cmd("status", { connected: false });
    await cmd("start", {
      commandId: crypto.randomUUID(),
      created: Date.now(),
      expectedRevision: before.revision,
      runId: null,
      payload: {
        background: true,
        plan: {
          name: "Smoke",
          items: Array.from({ length: turns }, (_, i) => ({
            text: "Example " + i,
          })),
        },
      },
    });
    // Explicitly detach before closing. Windows normally hides the renderer in the tray.
    const first = await cmd("status", { connected: false });
    if (!first.run?.active || first.run.completed !== 0 || !first.run.current)
      throw Error("Expected first turn in progress");
    await cmd("detach");
    const win = await app.browserWindow(page);
    await win.evaluate((w) => w.close());
    await sleep(700);
    if (await win.evaluate((w) => w.isVisible()))
      throw Error("window still visible");
    console.log("closed");
    // Stay disconnected beyond the 15 second screen lease.
    await sleep(17000);
    for (let i = 0; i < 100; i++) {
      const state = await cmd("status", { connected: false });
      if (!state.run?.active) break;
      await sleep(500);
    }
    if (await win.evaluate((w) => w.isVisible()))
      throw Error("Window reopened before reconnect");
    await win.evaluate((w) => w.show());
    await page.reload();
    await ready();
    const result = await cmd("status", { connected: true });
    console.log("reconnected", result.run?.completed, result.run?.active);
    if (result.run?.completed !== turns || result.run?.active)
      throw Error("incomplete");
  }
} finally {
  if (app) {
    await app
      .evaluate(({ app }) => {
        setTimeout(() => app.exit(0), 50);
      })
      .catch(() => {});
    await sleep(1700);
  }
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 500,
  });
}
