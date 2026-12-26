// A standalone host instance, communicating only through the test IPC channel.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { initialize } from "../../src/journal.js";
import { apply } from "../../src/index.js";
let handler;
apply({
  inject(_, mount) {
    mount({
      profileContext: { dir: process.argv[2] },
      effect: (fn) => fn(),
      webServer: {
        register(route) {
          handler = route.handler;
        },
      },
    });
  },
});
process.on("message", async (doc) => {
  let status = 200;
  const req = {
    method: doc ? "POST" : "GET",
    headers: { "x-prompt-queue": "1", "content-type": "application/json" },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(doc));
    },
  };
  const res = {
    setHeader() {},
    writeHead(code) {
      status = code;
      return this;
    },
    end(body) {
      process.send({ status, body: body && JSON.parse(body) });
    },
  };
  const peer = { principal: { kind: "owner" } };
  if (doc?.operation === "run" && doc.action !== "read") {
    // Instantiate the actual v2 storage via the read route. Writes from
    // the old HTTP protocol are forbidden, so exercise the private writer.
    await handler(
      {
        ...req,
        async *[Symbol.asyncIterator]() {
          yield Buffer.from(
            JSON.stringify({
              operation: "run",
              action: "read",
              session: doc.session,
            }),
          );
        },
      },
      { ...res, end() {} },
      peer,
    );
    const db = new DatabaseSync(
      join(process.argv[2], "prompt-queue", "runs-v2.sqlite"),
    );
    try {
      const result = initialize(db).handle(doc);
      process.send({ status: result.error ?? 200, body: result });
    } catch {
      process.send({ status: 500 });
    } finally {
      db.close();
    }
    return;
  }
  await handler(req, res, peer);
});
