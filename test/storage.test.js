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
  doc.list.push({ name: "A", rows: [{ text: "one\n\ntwo", repeat: 2 }] });
  assert.equal((await call(doc)).status, 200);
  assert.equal((await call(doc)).status, 409);
  assert.deepEqual((await (await call()).json()).list, doc.list);
  doc.list[0].rows[0].repeat = 0;
  assert.equal((await call(doc)).status, 400);
  const file = join(dir, "prompt-queue", "presets.json");
  await writeFile(file, "invalid");
  assert.equal((await call()).status, 500);
  assert.equal(await readFile(file, "utf8"), "invalid");
});
