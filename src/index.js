import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { expand, defaults } from "./presets.js";

function validate(list) {
  if (!Array.isArray(list)) throw Error();
  const names = new Set(defaults.map((p) => p.name));
  for (const p of list) {
    expand(p);
    if (names.has(p.name)) throw Error();
    names.add(p.name);
  }
}
export function apply(ctx) {
  ctx.inject(["webServer", "profileContext"], (scope) => {
    const dir = join(scope.profileContext.dir, "prompt-queue");
    const file = join(dir, "presets.json");
    let busy = false;
    async function read() {
      try {
        const doc = JSON.parse(await readFile(file, "utf8"));
        if (typeof doc.revision !== "string") throw Error();
        validate(doc.list);
        return doc;
      } catch (e) {
        if (e.code === "ENOENT") return { revision: "initial", list: [] };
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
              return res.end(JSON.stringify(await read()));
            if (
              req.method !== "POST" ||
              req.headers["content-type"] !== "application/json"
            )
              return fail(405);
            let size = 0;
            const chunks = [];
            for await (const chunk of req) {
              size += chunk.length;
              if (size > 2097152) return fail(413);
              chunks.push(chunk);
            }
            let data;
            try {
              data = JSON.parse(Buffer.concat(chunks).toString());
              validate(data.list);
            } catch {
              return fail(400);
            }
            if (busy) return fail(409);
            busy = true;
            try {
              if ((await read()).revision !== data.revision) return fail(409);
              const revision = randomUUID();
              const body = JSON.stringify({ revision, list: data.list });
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
              busy = false;
            }
          } catch {
            return fail(500);
          }
        },
      }),
    );
  });
}
