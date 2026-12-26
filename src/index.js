import { profileLimit, serializeProfile } from "./profile.js";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { canTransfer, MAX_TURNS, RUN_LIMIT } from "./wire.js";
import { createReadStream } from "node:fs";
import { buffer } from "node:stream/consumers";
import { mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { identify, initial, validate, withCombinations } from "./library.js";

class ProfileTooLarge extends Error {}

/** @param {string} file */
async function readProfileFile(file) {
  // end is inclusive. Read one extra byte to distinguish overflow from an exact fit.
  const raw = await buffer(
    createReadStream(file, { start: 0, end: profileLimit }),
  );
  if (raw.length > profileLimit) throw new ProfileTooLarge();
  return raw;
}

// A separate SQLite file supplies a process-scoped write lock. Do not
// block the event loop while another handler is awaiting filesystem I/O.
async function lockProfile(dir) {
  await mkdir(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "presets.lock.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=0");
    for (let attempt = 0; ; attempt++) {
      try {
        db.exec("BEGIN IMMEDIATE");
        return () => db.close();
      } catch (e) {
        if (e.errcode !== 5 || attempt >= 100) throw e;
        await delay(20);
      }
    }
  } catch (error) {
    db.close();
    throw error;
  }
}

// Independent of the exported document and its optimistic revision.
// Each operation changes one ID so concurrent tabs do not overwrite a list.
async function preferences(dir, { action, id }, read) {
  if (!["read", "pin", "unpin", "recent"].includes(action)) return null;
  if (action !== "read") {
    if (typeof id !== "string" || !id.trim()) return null;
    if (action !== "unpin") {
      const { doc } = await read();
      if (![...doc.list, ...doc.combos].some((p) => p.id === id)) return null;
    }
  }
  await mkdir(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "preferences.sqlite"));
  try {
    db.exec(
      "PRAGMA busy_timeout=1500; CREATE TABLE IF NOT EXISTS entries(kind TEXT,id TEXT, UNIQUE(kind,id)); BEGIN IMMEDIATE",
    );
    if (action === "unpin")
      db.prepare("DELETE FROM entries WHERE kind='pin' AND id=?").run(id);
    if (action === "pin")
      db.prepare("INSERT OR IGNORE INTO entries VALUES('pin',?)").run(id);
    if (action === "recent") {
      db.prepare("INSERT OR REPLACE INTO entries VALUES('recent',?)").run(id);
      db.exec(
        "DELETE FROM entries WHERE kind='recent' AND rowid NOT IN (SELECT rowid FROM entries WHERE kind='recent' ORDER BY rowid DESC LIMIT 8)",
      );
    }
    const ids = (kind) =>
      db
        .prepare("SELECT id FROM entries WHERE kind=? ORDER BY rowid DESC")
        .all(kind)
        .map((x) => x.id);
    const result = { pinned: ids("pin"), recent: ids("recent") };
    db.exec("COMMIT");
    return result;
  } finally {
    db.close();
  }
}

// One synchronous admission on the live DSH agent. No per-message RPC fallback:
// a partial batch could start before a rollback could remove it.
export function enqueueNative(scope, session, texts) {
  if (
    !Array.isArray(texts) ||
    !texts.length ||
    texts.length > MAX_TURNS ||
    texts.some((text) => typeof text !== "string" || !text.trim())
  )
    return { error: 400 };
  const agent = scope.agents?.get(session);
  const inbox = agent?.inbox;
  if (
    !agent ||
    agent.id !== session ||
    !agent.session ||
    scope.sessions?.get(session) !== agent.session ||
    agent.options?.subagentDepth > 0 ||
    agent.lifetimeSignal?.aborted ||
    !["idle", "running"].includes(agent.status) ||
    !Array.isArray(inbox?.nextTurn) ||
    typeof inbox.splice !== "function" ||
    (typeof agent.wake !== "function" && typeof agent.wakeDriver !== "function")
  )
    return { error: 503 };
  const available = Math.max(0, MAX_TURNS - inbox.nextTurn.length);
  if (texts.length > available) return { error: 409, available };
  const messages = texts.map((text) =>
    Object.freeze({
      role: "user",
      id: randomUUID(),
      source: Object.freeze({ kind: "user", rpcId: randomUUID() }),
      content: Object.freeze([Object.freeze({ type: "text", text })]),
    }),
  );
  // Mirror DSH send(): latch the wake if an abort was already in progress.
  const afterAbort = !!agent.phase?.abort?.signal.aborted;
  inbox.splice("next-turn", Infinity, 0, messages);
  // Wake only after the checkpoint transaction commits. A driver error must
  // never make an already inserted batch available for recovery again.
  return {
    added: messages.length,
    wake() {
      if (typeof agent.wake === "function") agent.wake();
      else agent.wakeDriver(afterAbort);
    },
  };
}

export function apply(ctx) {
  ctx.inject(["webServer", "profileContext", "agents", "sessions"], (scope) => {
    const dir = join(scope.profileContext.dir, "prompt-queue");
    const file = join(dir, "presets.json");
    let records;
    scope.effect(() => () => records?.close());
    async function read() {
      try {
        const raw = await readProfileFile(file);
        const doc = JSON.parse(raw.toString());
        if (doc.schema === undefined) return { doc: initial(doc), legacy: raw };
        return { doc: withCombinations(doc) };
      } catch (e) {
        if (e.code === "ENOENT") return { doc: initial() };
        throw e;
      }
    }
    scope.effect(() =>
      scope.webServer.register({
        path: "/prompt-queue/presets",
        kind: "exact",
        auth: "required",
        async handler(req, res, peer) {
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Content-Type", "application/json");
          const fail = (status) => res.writeHead(status).end();
          const site = req.headers["sec-fetch-site"];
          if (
            peer?.principal.kind !== "owner" ||
            (site && site !== "same-origin") ||
            req.headers["x-prompt-queue"] !== "1"
          )
            return fail(403);
          try {
            if (req.method === "GET")
              return res.end(JSON.stringify((await read()).doc));
            if (
              req.method !== "POST" ||
              req.headers["content-type"] !== "application/json"
            )
              return fail(405);
            let size = 0;
            const chunks = [];
            for await (const chunk of req) {
              size += chunk.length;
              if (size > RUN_LIMIT) return fail(413);
              chunks.push(chunk);
            }
            let data;
            try {
              data = JSON.parse(Buffer.concat(chunks).toString());
              if (!["history", "run", "native"].includes(data?.operation)) {
                if (size > profileLimit) return fail(413);
                if (data?.operation !== "preferences") validate(data);
              }
            } catch {
              return fail(400);
            }
            if (data.operation === "native") {
              const { journal } = await import("./journal.js");
              records ??= journal(dir);
              const saved = records.handle({
                action: "read",
                session: data.session,
              });
              if (saved.error) return fail(saved.error);
              if (data.action === "transfer") {
                if (
                  !saved.state ||
                  !canTransfer(saved.state) ||
                  saved.generation !== data.generation ||
                  saved.revision !== data.revision
                )
                  return fail(423);
                const texts = saved.state.pending.map((item) => item.text);
                const result = records.handle(
                  {
                    operation: "run",
                    action: "clear",
                    session: data.session,
                    owner: data.owner,
                    generation: data.generation,
                    revision: data.revision,
                    result: "stop",
                  },
                  () => enqueueNative(scope, data.session, texts),
                );
                if (result.error && result.available === undefined)
                  return fail(result.error === 409 ? 423 : result.error);
                result.wake?.();
                res.statusCode = result.error ?? 200;
                return res.end(JSON.stringify(result));
              }
              if (saved.state) return fail(423);
              const result = enqueueNative(scope, data.session, data.texts);
              result.wake?.();
              res.statusCode = result.error ?? 200;
              return res.end(JSON.stringify(result));
            }
            if (data.operation === "preferences") {
              const prefs = await preferences(dir, data, read);
              return prefs ? res.end(JSON.stringify(prefs)) : fail(400);
            }
            if (["history", "run"].includes(data.operation)) {
              const { journal } = await import("./journal.js");
              records ??= journal(dir);
              const result = records.handle(data);
              if (result.error) return fail(result.error);
              return res.end(JSON.stringify(result));
            }
            const unlock = await lockProfile(dir);
            try {
              const current = await read();
              if (current.doc.revision !== data.revision)
                return res.writeHead(409).end(JSON.stringify(current.doc));
              const revision = randomUUID();
              const body = serializeProfile(identify(data), revision);
              if (body === null) return fail(413);
              if (current.legacy) {
                const backup = join(dir, "presets.v1.backup.json");
                try {
                  await writeFile(backup, current.legacy, {
                    flag: "wx",
                    mode: 0o600,
                  });
                } catch (e) {
                  if (
                    e.code !== "EEXIST" ||
                    !(await readProfileFile(backup)).equals(current.legacy)
                  )
                    throw e;
                }
              }
              await mkdir(dir, { recursive: true });
              const temp = join(dir, revision + ".tmp");
              try {
                await writeFile(temp, body, { flag: "wx", mode: 0o600 });
                await rename(temp, file);
              } finally {
                await unlink(temp).catch(() => {});
              }
              res.end(body);
            } finally {
              unlock();
            }
          } catch (error) {
            return fail(error instanceof ProfileTooLarge ? 413 : 500);
          }
        },
      }),
    );
  });
}
