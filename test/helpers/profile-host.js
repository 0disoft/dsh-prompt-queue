// A standalone host instance, communicating only through the test IPC channel.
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
  await handler(req, res, { principal: { kind: "owner" } });
});
