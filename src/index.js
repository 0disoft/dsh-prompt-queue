import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { RUN_LIMIT } from "./wire.js";
import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { initial, validate, withCombinations } from "./library.js";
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

export function apply(ctx) {
  ctx.inject(["webServer", "profileContext"], (scope) => {
    const dir = join(scope.profileContext.dir, "prompt-queue");
    const file = join(dir, "presets.json");
    let records;
    scope.effect(() => () => records?.close());
    async function read() {
      try {
        const raw = await readFile(file);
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
              if (data?.operation !== "run") {
                if (size > 2097152) return fail(413);
                validate(data);
              }
            } catch {
              return fail(400);
            }
            if (data.operation === "run") {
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
                    !(await readFile(backup)).equals(current.legacy)
                  )
                    throw e;
                }
              }
              const revision = randomUUID();
              const body = JSON.stringify({
                schema: 2,
                revision,
                library: data.library,
                list: data.list,
                combos: data.combos,
              });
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
          } catch {
            return fail(500);
          }
        },
      }),
    );
  });
}
