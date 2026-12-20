import { fork } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { apply } from "../src/index.js";

test("profile storage: owner only, validated, revision checked, survives a new client", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pq-storage-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let route;
  apply({
    inject(_, fn) {
      fn({
        profileContext: { dir },
        effect: (fn) => fn(),
        webServer: { register: (r) => (route = r) },
      });
    },
  });
  const server = createServer((req, res) =>
    route.handler(req, res, { principal: { kind: req.headers.role } }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const call = (body, role = "owner") =>
    fetch("http://127.0.0.1:" + server.address().port + route.path, {
      headers: {
        role,
        "X-Prompt-Queue": "1",
        "Content-Type": "application/json",
      },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
  assert.equal((await call(undefined, "guest")).status, 403);
  const doc = await (await call()).json();
  doc.list.push({
    id: "a",
    name: "A",
    rows: [{ rowId: "test-row", text: "one\n\ntwo", repeat: 2 }],
  });
  assert.equal((await call(doc)).status, 200);
  assert.equal((await call(doc)).status, 409);
  assert.deepEqual((await (await call()).json()).list, doc.list);
  doc.list.at(-1).rows[0].repeat = 0;
  assert.equal((await call(doc)).status, 400);
  const file = join(dir, "prompt-queue", "presets.json");
  const raw = JSON.stringify(
    {
      revision: "old",
      list: [{ name: "My legacy", rows: [{ text: "x\n\ny", repeat: 2 }] }],
    },
    null,
    2,
  );
  await writeFile(file, raw);
  const migrated = await (await call()).json();
  assert.equal(await readFile(file, "utf8"), raw);
  assert.equal(migrated.schema, 2);
  assert.equal((await call(migrated)).status, 200);
  assert.equal(
    await readFile(join(dir, "prompt-queue", "presets.v1.backup.json"), "utf8"),
    raw,
  );
  assert.equal((await (await call()).json()).list.at(-1).name, "My legacy");
  await writeFile(file, "invalid");
  assert.equal((await call()).status, 500);
  assert.equal(await readFile(file, "utf8"), "invalid");
});
test("independent host instances serialize a shared profile and return the winner on conflict", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pq-hosts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  function host() {
    const child = fork(
      new URL("./helpers/profile-host.js", import.meta.url),
      [dir],
      { windowsHide: true, execArgv: [] },
    );
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.disconnect();
        await exited;
      }
    });
    return async (doc = null) => {
      const message = once(child, "message", {
        signal: AbortSignal.timeout(10000),
      });
      child.send(doc);
      return (await message)[0];
    };
  }
  const a = host(),
    b = host();
  let base = (await a()).body;
  for (let i = 0; i < 4; i++) {
    const edit = (name) => ({
      ...base,
      list: base.list.map((p, j) => (j ? p : { ...p, name: name + i })),
    });
    const results = await Promise.all([a(edit("left")), b(edit("right"))]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    base = (await b()).body;
    assert.deepEqual(results.find((r) => r.status === 409).body, base);
    assert.deepEqual(results.find((r) => r.status === 200).body, base);
  }
});
