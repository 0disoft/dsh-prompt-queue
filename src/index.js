import { executionHost } from "./execution-host.js";
import { profileLimit, serializeProfile } from "./profile.js";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { RUN_LIMIT } from "./wire.js";
import {
  createReadStream,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  openSync,
} from "node:fs";
import { buffer } from "node:stream/consumers";
import { mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { identify, initial, validate, withCombinations } from "./library.js";

class ProfileTooLarge extends Error {}

// Keep JSON.parse's BOM handling and reject malformed bytes before any write.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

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
  await mkdir(dir, { recursive: true, mode: 0o700 });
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
  let saved;
  if (action !== "read") {
    if (typeof id !== "string" || !id.trim()) return null;
    if (action !== "unpin") {
      const { doc } = await read();
      saved = new Set([...doc.list, ...doc.combos].map((p) => p.id));
      if (!saved.has(id)) return null;
    }
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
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
      const remove = db.prepare("DELETE FROM entries WHERE kind='recent' AND id=?");
      for (const row of db.prepare("SELECT id FROM entries WHERE kind='recent'").all())
        if (!saved.has(row.id)) remove.run(row.id);
      db.prepare("INSERT OR REPLACE INTO entries VALUES('recent',?)").run(id);
      // Pins appear separately. Keep their recency for unpinning only in spare slots.
      db.exec(
        `DELETE FROM entries WHERE kind='recent' AND rowid NOT IN (
          SELECT r.rowid FROM entries r WHERE r.kind='recent'
          ORDER BY EXISTS (
            SELECT 1 FROM entries p WHERE p.kind='pin' AND p.id=r.id
          ), r.rowid DESC LIMIT 8
        )`,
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

// Older installations used the process umask for the directory containing
// plaintext recovery data. Restrict the directory itself, including SQLite
// sidecars, without changing the host profile or following a symlink.
function protectExistingDirectory(dir) {
  if (process.platform === "win32") return;
  let fd;
  try {
    fd = openSync(
      dir,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  try {
    const { mode } = fstatSync(fd);
    if (mode & 0o077) fchmodSync(fd, mode & 0o700);
  } finally {
    closeSync(fd);
  }
}

export function apply(ctx) {
  ctx.inject(["webServer", "profileContext", "agents", "sessions"], (scope) => {
    const dir = join(scope.profileContext.dir, "prompt-queue");
    protectExistingDirectory(dir);
    const file = join(dir, "presets.json");
    let engine;
    function execution() {
      return (engine ??= executionHost(dir, scope));
    }
    scope.effect(() => () => engine?.close());
    async function read() {
      try {
        const raw = await readProfileFile(file);
        const doc = JSON.parse(utf8.decode(raw));
        if (doc.schema === undefined) return { doc: initial(doc), legacy: raw };
        return { doc: withCombinations(doc) };
      } catch (e) {
        if (e.code === "ENOENT") return { doc: initial() };
        throw e;
      }
    }
    for (const commands of [true, false])
      scope.effect(() =>
        scope.webServer.register({
          path: commands
            ? "/prompt-queue/v2/commands"
            : "/prompt-queue/presets",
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
              req.headers["x-prompt-queue"] !== (commands ? "2" : "1")
            )
              return fail(403);
            try {
              if (commands && req.method === "GET")
                return res.end(
                  JSON.stringify({
                    protocol: 2,
                    authority: "host",
                    background: true,
                    sharedReview: true,
                    reservations: true,
                  }),
                );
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
                data = JSON.parse(utf8.decode(Buffer.concat(chunks)));
                if (
                  !commands &&
                  !["history", "run", "native", "command"].includes(
                    data?.operation,
                  )
                ) {
                  if (size > profileLimit) return fail(413);
                  if (data?.operation !== "preferences") validate(data);
                }
              } catch {
                return fail(400);
              }
              if (!data || typeof data !== "object") return fail(400);
              if (commands) {
                const result = await execution().execute(data);
                res.statusCode = result.error ?? 200;
                return res.end(JSON.stringify(result));
              }
              if (
                data.operation === "native" ||
                data.operation === "command" ||
                (data.operation === "run" && data.action !== "read")
              )
                return fail(426);
              if (data.operation === "preferences") {
                // Never prune another tab's new IDs against a pre-save profile.
                const release = data.action === "recent" ? await lockProfile(dir) : null;
                try {
                  const prefs = await preferences(dir, data, read);
                  return prefs ? res.end(JSON.stringify(prefs)) : fail(400);
                } finally {
                  release?.();
                }
              }
              if (["history", "run"].includes(data.operation)) {
                const result =
                  data.operation === "run"
                    ? execution().read(data.session)
                    : execution().history(data, scope);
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
                await mkdir(dir, { recursive: true, mode: 0o700 });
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
              if (
                error?.status === 410 ||
                error?.status === 423 ||
                error?.status === 409 ||
                error?.status === 413 ||
                error?.status === 400 ||
                error?.status === 422 ||
                error?.status === 503
              )
                return fail(error.status);
              return fail(error instanceof ProfileTooLarge ? 413 : 500);
            }
          },
        }),
      );
  });
}
