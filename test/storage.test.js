import { fork } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  stat,
  writeFile,
  readFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { journal } from "../src/journal.js";
import { apply } from "../src/index.js";

async function profileServer(t, services = {}, prepare) {
  const dir = await mkdtemp(join(tmpdir(), "pq-storage-"));
  const cleanups = [];
  t.after(async () => {
    for (const dispose of cleanups) dispose();
    await rm(dir, { recursive: true, force: true });
  });
  await prepare?.(dir);
  const routes = new Map();
  apply({
    inject(_, fn) {
      fn({
        ...services,
        profileContext: { dir },
        effect: (fn) => {
          const dispose = fn();
          if (typeof dispose === "function") cleanups.push(dispose);
        },
        webServer: {
          register: (r) => {
            assert.equal(r.auth, "required");
            routes.set(r.path, r);
          },
        },
      });
    },
  });
  const server = createServer((req, res) =>
    routes
      .get(req.url)
      .handler(req, res, { principal: { kind: req.headers.role } }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const call = (
    body,
    role = "owner",
    { site = "", legacy = false, marker = undefined } = {},
  ) => {
    const commands = !legacy && ["native", "command"].includes(body?.operation);
    marker ??= commands ? "2" : "1";
    const headers = new Headers({ role, "Content-Type": "application/json" });
    if (site) headers.set("Sec-Fetch-Site", site);
    if (marker) headers.set("X-Prompt-Queue", marker);
    return fetch(
      "http://127.0.0.1:" +
        server.address().port +
        (commands ? "/prompt-queue/v2/commands" : "/prompt-queue/presets"),
      {
        headers,
        method: body ? "POST" : "GET",
        body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
      },
    );
  };
  return { call, dir };
}

if (process.platform !== "win32") {
  for (const existing of [false, true]) {
    test("private queue storage on POSIX, existing=" + existing, async (t) => {
      const { call, dir } = await profileServer(t, {}, async (root) => {
        await chmod(root, 0o755);
        if (existing) {
          const path = join(root, "prompt-queue");
          await mkdir(path);
          await chmod(path, 0o755);
          await writeFile(join(path, "marker"), "preserved");
        }
      });
      const path = join(dir, "prompt-queue");
      if (existing) {
        assert.equal((await stat(path)).mode & 0o777, 0o700);
        assert.equal(await readFile(join(path, "marker"), "utf8"), "preserved");
      }
      const response = await call({
        operation: "run",
        action: "read",
        session: "example",
      });
      assert.equal(response.status, 200);
      assert.ok((await stat(join(path, "runs.sqlite"))).isFile());
      assert.equal((await stat(path)).mode & 0o777, 0o700);
      assert.equal((await stat(dir)).mode & 0o777, 0o755);
    });
  }
}

test("profile route requires host authentication and rejects foreign or unmarked owner requests before reading or writing", async (t) => {
  const { call } = await profileServer(t);
  const local = { site: "same-origin" };
  const doc = await (await call(undefined, "owner", local)).json();
  doc.list[0].name = "Saved walk";
  const saved = await call(doc, "owner", local);
  assert.equal(saved.status, 200);
  const before = await saved.json();
  const draft = structuredClone(before);
  draft.list[0].name = "Changed walk";
  for (const headers of [
    { site: "cross-site" },
    { site: "same-site" },
    { ...local, marker: "" },
    { ...local, marker: "0" },
  ]) {
    for (const body of [undefined, draft]) {
      const denied = await call(body, "owner", headers);
      assert.equal(denied.status, 403, JSON.stringify(headers));
      assert.equal(await denied.text(), "");
    }
  }
  assert.deepEqual(
    await (await call(undefined, "owner", local)).json(),
    before,
  );
  const accepted = await call(draft, "owner", local);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).list[0].name, "Changed walk");
});
test("first save limits the stored UTF-8 document including generated revision and row IDs", async (t) => {
  const { call, dir } = await profileServer(t);
  const original = await (await call()).json();
  const doc = structuredClone(original);
  const limit = 2 * 1024 * 1024;
  const bytes = (obj) => Buffer.byteLength(JSON.stringify(obj));
  doc.library[0].text = "한글😀";
  doc.library[0].text += "x".repeat(
    limit - bytes({ ...doc, revision: "0".repeat(36) }),
  );
  const oversized = structuredClone(doc);
  oversized.library[0].text += "x";
  assert.ok(bytes(oversized) < limit);
  assert.equal((await call(oversized)).status, 413);
  const legacy = structuredClone(oversized);
  delete legacy.list[0].rows[0].rowId;
  assert.equal((await call(legacy)).status, 413);
  assert.deepEqual(await (await call()).json(), original);
  const response = await call(doc);
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(bytes(saved), limit);
  assert.equal(
    (await readFile(join(dir, "prompt-queue", "presets.json"))).length,
    limit,
  );
  assert.equal((await call(saved)).status, 200);
});

test("profile storage: owner only, validated, revision checked, survives a new client", async (t) => {
  const { call, dir } = await profileServer(t);
  assert.equal((await call(undefined, "guest")).status, 403);
  const doc = await (await call()).json();
  const pref = (action, id) => ({ operation: "preferences", action, id });
  assert.equal((await call(pref("pin", "minor"), "guest")).status, 403);
  assert.equal((await call(pref("pin", "missing"))).status, 400);
  assert.equal((await call(pref("pin", "minor"))).status, 200);
  await call(pref("recent", "major"));
  await call(pref("recent", "minor"));
  await call(pref("recent", "major"));
  assert.deepEqual(await (await call(pref("read"))).json(), {
    pinned: ["minor"],
    recent: ["major", "minor"],
  });
  assert.deepEqual(await (await call()).json(), doc);
  assert.deepEqual(
    (await (await call(pref("unpin", "minor"))).json()).pinned,
    [],
  );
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
test("invalid UTF-8 cannot silently replace prompt text in profile reads or writes", async (t) => {
  const { call, dir } = await profileServer(t);
  const doc = await (await call()).json();
  doc.library[0].text = "Park � walk";
  const saved = await (await call(doc)).json();
  assert.equal(saved.library[0].text, doc.library[0].text);
  const file = join(dir, "prompt-queue", "presets.json");
  const original = await readFile(file);
  const [head, tail] = JSON.stringify(saved).split("�");
  const broken = Buffer.concat([
    Buffer.from(head),
    Buffer.from([0xff]),
    Buffer.from(tail),
  ]);
  assert.equal((await call(broken)).status, 400);
  assert.deepEqual(await readFile(file), original);

  await writeFile(file, broken);
  assert.equal((await call()).status, 500);
  assert.equal((await call(saved)).status, 500);
  assert.deepEqual(await readFile(file), broken);

  await writeFile(file, original);
  assert.deepEqual(await (await call()).json(), saved);
});

test("independent host instances serialize a shared profile and return the winner on conflict", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pq-hosts-"));
  const children = [];
  t.after(async () => {
    // Windows cannot unlink the profile lock while either host is alive.
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const exited = once(child, "exit");
        if (child.connected) child.disconnect();
        await exited;
      }),
    );
    await rm(dir, { recursive: true, force: true });
  });
  function host() {
    const child = fork(
      new URL("./helpers/profile-host.js", import.meta.url),
      [dir],
      { windowsHide: true, execArgv: [] },
    );
    children.push(child);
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
  await Promise.all([
    a({ operation: "preferences", action: "pin", id: "minor" }),
    b({ operation: "preferences", action: "pin", id: "major" }),
  ]);
  const pref = await b({ operation: "preferences", action: "read" });
  assert.deepEqual(pref.body.pinned.sort(), ["major", "minor"]);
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

test("recent IDs are profile-specific, deduplicated and limited to eight", async (t) => {
  async function open() {
    const dir = await mkdtemp(join(tmpdir(), "pq-preferences-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    let handler;
    apply({
      inject(_, mount) {
        mount({
          profileContext: { dir },
          effect: (fn) => fn(),
          webServer: { register: (route) => (handler = route.handler) },
        });
      },
    });
    return async (body) => {
      let result;
      await handler(
        {
          method: body ? "POST" : "GET",
          headers: {
            "content-type": "application/json",
            "x-prompt-queue": "1",
          },
          async *[Symbol.asyncIterator]() {
            yield Buffer.from(JSON.stringify(body));
          },
        },
        { setHeader() {}, end: (text) => (result = JSON.parse(text)) },
        { principal: { kind: "owner" } },
      );
      return result;
    };
  }
  const a = await open(),
    b = await open(),
    doc = await a();
  const ids = Array.from({ length: 10 }, (_, i) => "custom-" + i);
  doc.list.push(
    ...ids.map((id) => ({
      id,
      name: id,
      rows: [{ rowId: "row", text: "x", repeat: 1 }],
    })),
  );
  await a(doc);
  const read = { operation: "preferences", action: "read" };
  for (const id of ids) await a({ ...read, action: "recent", id });
  assert.deepEqual((await a(read)).recent, ids.slice(2).reverse());
  await a({ ...read, action: "pin", id: "minor" });
  await a({ ...read, action: "recent", id: "minor" });
  assert.deepEqual(await a(read), {
    pinned: ["minor"],
    recent: ids.slice(2).reverse(),
  });
  // Pinning an already recent item must also free its slot on the next run.
  await a({ ...read, action: "pin", id: ids[9] });
  await a({ ...read, action: "recent", id: ids[0] });
  assert.deepEqual((await a(read)).recent, [ids[0], ...ids.slice(2, 9).reverse()]);
  assert.deepEqual(await b(read), { pinned: [], recent: [] });
});

test("deleted lists and combinations cannot evict live recent IDs", async (t) => {
  const { call } = await profileServer(t);
  const doc = await (await call()).json();
  const ids = Array.from({ length: 8 }, (_, i) => "saved-" + i);
  doc.list.push(...ids.map((id) => ({
    id, name: id, rows: [{ rowId: "row", text: "example", repeat: 1 }],
  })));
  const saved = await (await call(doc)).json();
  const recent = async (id) =>
    (await call({ operation: "preferences", action: "recent", id })).json();
  for (const id of [...ids.slice(0, 6), "audit", "minor-full"]) await recent(id);
  saved.list = saved.list.filter((p) => p.id !== "audit");
  saved.combos = saved.combos.filter((p) => p.id !== "minor-full");
  assert.equal((await call(saved)).status, 200);
  await recent(ids[6]);
  assert.deepEqual((await recent(ids[7])).recent, ids.slice().reverse());
});

test("an intentionally empty profile remains empty after save and reload", async (t) => {
  const { call } = await profileServer(t);
  const doc = await (await call()).json();
  const empty = { ...doc, list: [], library: [], combos: [] };
  const response = await call(empty);
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.deepEqual(saved, { ...empty, revision: saved.revision });
  assert.deepEqual(await (await call()).json(), saved);
});

function nativeHost(pending) {
  const session = {};
  const calls = [];
  const agent = {
    id: "chat",
    session,
    status: "running",
    inbox: {
      nextTurn: Array.from({ length: pending }, () => ({
        id: crypto.randomUUID(),
      })),
      splice(target, index, remove, messages) {
        calls.push([target, messages.length]);
        this.nextTurn.splice(index, remove, ...messages);
      },
    },
    wakeDriver(aborted) {
      calls.push(["wake", aborted]);
    },
  };
  return {
    agent,
    calls,
    services: {
      agents: new Map([["chat", agent]]),
      sessions: new Map([["chat", session]]),
    },
  };
}
const nativeBatch = (n) => ({
  batchId: crypto.randomUUID(),
  operation: "native",
  session: "chat",
  texts: Array.from({ length: n }, (_, i) => "prompt " + i),
});

test("native queue rejects all 22 at 87 pending and accepts exactly 13 in one splice", async (t) => {
  const { agent, calls, services } = nativeHost(87);
  const { call } = await profileServer(t, services);
  const before = [...agent.inbox.nextTurn];
  const rejected = await call(nativeBatch(22));
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).available, 13);
  assert.deepEqual(agent.inbox.nextTurn, before);
  assert.deepEqual(calls, []);
  const batch = nativeBatch(13);
  batch.texts[1] = batch.texts[0];
  assert.deepEqual(await (await call(batch)).json(), { added: 13 });
  assert.deepEqual(calls, [
    ["next-turn", 13],
    ["wake", false],
  ]);
  const queue = agent.inbox.nextTurn;
  assert.equal(queue.length, 100);
  assert.deepEqual(queue.slice(0, 87), before);
  const inserted = queue.slice(87);
  assert.deepEqual(
    inserted.map((x) => x.content[0].text),
    batch.texts,
  );
  assert.equal(new Set(inserted.map((x) => x.source.rpcId)).size, 13);
  assert.equal(new Set(inserted.map((x) => x.id)).size, 13);
  assert.equal((await call(nativeBatch(1))).status, 409);
  assert.equal(queue.length, 100);
});
test("two tabs racing for the last slots cannot both reserve them", async (t) => {
  const { agent, calls, services } = nativeHost(70);
  const { call } = await profileServer(t, services);
  const responses = await Promise.all([
    call(nativeBatch(22)),
    call(nativeBatch(22)),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.equal(agent.inbox.nextTurn.length, 92);
  assert.equal(calls.length, 2);
});
test("native admission rejects invalid, unauthorized and unsupported requests before any insertion", async (t) => {
  const { agent, calls, services } = nativeHost(0);
  const { call } = await profileServer(t, services);
  const batch = nativeBatch(3);
  assert.equal((await call(batch, "guest")).status, 403);
  assert.equal(
    (await call(batch, "owner", { site: "cross-site" })).status,
    403,
  );
  for (const texts of [
    [],
    ["a", "b", " "],
    ["a", null],
    nativeBatch(101).texts,
  ]) {
    assert.equal((await call({ ...batch, texts })).status, 400);
  }
  assert.equal((await call({ ...batch, session: "stale" })).status, 503);
  agent.options = { subagentDepth: 1 };
  assert.equal((await call(batch)).status, 503);
  agent.options = {};
  delete agent.wakeDriver;
  assert.equal((await call(batch)).status, 503);
  assert.deepEqual(calls, []);
});

test("only the host can mutate checkpoints and legacy clients cannot send", async (t) => {
  const { services, calls } = nativeHost(0);
  const { call } = await profileServer(t, services);
  for (const body of [
    nativeBatch(1),
    { operation: "run", action: "save", session: "chat" },
  ]) {
    assert.equal((await call(body, "owner", { legacy: true })).status, 426);
  }
  assert.equal(
    (await call({ ...nativeBatch(1), action: "transfer" })).status,
    400,
  );
  assert.equal(
    (
      await call(
        { operation: "command", action: "start", session: "chat" },
        "guest",
      )
    ).status,
    403,
  );
  assert.deepEqual(calls, []);
});

test("handoff is fenced by owner and revision, leaves no partial batch and cannot repeat", async (t) => {
  const { agent, services, calls } = nativeHost(99);
  // The old owner/revision protocol is now private to the host.
  const dir = await mkdtemp(join(tmpdir(), "pq-handoff-"));
  const records = journal(dir);
  t.after(async () => {
    records.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = async (msg) => {
    const result =
      msg.operation === "native"
        ? records.native(services, msg)
        : records.handle(msg, services);
    return Response.json(result, { status: result.error ?? 200 });
  };
  const session = "chat",
    owner = "holder";
  const first = await call({
    operation: "run",
    action: "start",
    session,
    owner,
    generation: 0,
    revision: 0,
    state: {
      version: 1,
      runId: "transfer",
      name: "saved",
      total: 3,
      completed: 1,
      skipped: 0,
      reason: "복구 확인",
      pending: [
        { key: 2, review: false, text: "second" },
        { key: 3, review: false, text: "third" },
      ],
    },
  });
  const { generation, revision } = await first.json();
  const request = {
    operation: "native",
    action: "transfer",
    session,
    owner,
    generation,
    revision,
  };
  const read = async () =>
    (await call({ operation: "run", action: "read", session })).json();
  assert.equal((await call({ ...request, owner: "wrong" })).status, 423);
  assert.equal((await call({ ...request, revision: 0 })).status, 423);
  assert.equal((await call(request)).status, 409);
  assert.equal((await read()).state.pending.length, 2);
  assert.deepEqual(calls, []);
  agent.inbox.nextTurn.shift();
  agent.wake = () => calls.push("wake");
  assert.deepEqual(await (await call(request)).json(), { added: 2 });
  assert.deepEqual(
    agent.inbox.nextTurn.slice(-2).map((x) => x.content[0].text),
    ["second", "third"],
  );
  assert.equal((await read()).state, null);
  assert.equal((await call(request)).status, 423);
  assert.deepEqual(calls, [["next-turn", 2], "wake"]);
});

test("two tabs with the same batch ID both see one native receipt and one insertion", async (t) => {
  const { services, agent, calls } = nativeHost(0);
  const { call } = await profileServer(t, services);
  const batch = { ...nativeBatch(3), batchId: crypto.randomUUID() };
  const responses = await Promise.all([call(batch), call(batch)]);
  for (const response of responses)
    assert.deepEqual(await response.json(), { added: 3 });
  assert.equal(agent.inbox.nextTurn.length, 3);
  assert.deepEqual(calls, [
    ["next-turn", 3],
    ["wake", false],
  ]);
  assert.equal((await call({ ...batch, texts: ["other"] })).status, 422);
  assert.equal(
    (await call({ ...batch, action: "status" }, "guest")).status,
    403,
  );
});

test("review sync and approval require same-origin owner access to this profile", async (t) => {
  const { call } = await profileServer(t);
  for (const action of ["status", "inspect", "approve", "disableSharing"]) {
    const msg = {
      operation: "command",
      session: "s",
      clientId: "screen",
      action,
      sync: true,
    };
    assert.equal((await call(msg, "guest")).status, 403);
    assert.equal(
      (await call(msg, "owner", { site: "cross-site" })).status,
      403,
    );
    assert.equal((await call(msg, "owner", { marker: "1" })).status, 403);
  }
});

test("the command route rejects malformed auto flags before a status handoff", async (t) => {
  const { call } = await profileServer(t);
  const status = {
    operation: "command",
    session: "chat",
    clientId: "screen",
    action: "status",
    connected: true,
  };
  for (const auto of ["false", "true", 0, 1, null, [], {}]) {
    assert.equal((await call({ ...status, auto })).status, 400);
  }
  for (const auto of [undefined, false, true]) {
    assert.equal((await call({ ...status, auto })).status, 200);
  }
});

test("a corrupt execution database returns an opaque server error and can be reopened after repair", async (t) => {
  const { call, dir } = await profileServer(t);
  const root = join(dir, "prompt-queue");
  await mkdir(root, { recursive: true });
  const path = join(root, "runs.sqlite");
  await writeFile(path, Buffer.alloc(1024, 65));
  const query = {
    operation: "command",
    action: "status",
    session: "chat",
    clientId: "screen",
  };
  const response = await call(query);
  assert.equal(response.status, 500);
  assert.equal(await response.text(), "");
  await writeFile(path, "");
  assert.equal((await call(query)).status, 200);
});
