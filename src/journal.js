import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const string = (x) => typeof x === "string" && x.trim().length > 0;
const count = (x) => Number.isInteger(x) && x >= 0 && x <= 100;
function valid(state) {
  if (
    !state ||
    state.version !== 1 ||
    !string(state.runId) ||
    !string(state.name) ||
    !Array.isArray(state.pending)
  )
    return false;
  const items = state.current
    ? [state.current, ...state.pending]
    : state.pending;
  return (
    count(state.completed) &&
    count(state.skipped) &&
    count(state.total) &&
    state.total > 0 &&
    state.total === items.length + state.completed + state.skipped &&
    items.every(
      (x) =>
        x &&
        Number.isSafeInteger(x.key) &&
        x.key > 0 &&
        string(x.text) &&
        typeof x.review === "boolean" &&
        (x.group === undefined || (count(x.group) && x.group > 0)),
    ) &&
    new Set(items.map((x) => x.key)).size === items.length &&
    (state.prior == null || count(state.prior)) &&
    (state.autoSkipped === undefined ||
      (count(state.autoSkipped) && state.autoSkipped <= state.skipped)) &&
    typeof state.reason === "string" &&
    (!state.current ||
      (string(state.requestId) && Number.isSafeInteger(state.after)))
  );
}

// Intern repeated prompt bodies only on disk. v0.4/v0.5 records remain readable.
export function pack(state) {
  const texts = new Map();
  function compact(item) {
    if (!texts.has(item.text)) texts.set(item.text, texts.size);
    return { ...item, text: texts.get(item.text) };
  }
  const pending = state.pending.map(compact);
  const current = state.current ? compact(state.current) : state.current;
  return JSON.stringify({
    ...state,
    pending,
    current,
    bodies: [...texts.keys()],
  });
}
export function unpack(body) {
  const doc = JSON.parse(body);
  if (!doc?.bodies) return doc;
  const { bodies, ...state } = doc;
  const restore = (item) => ({ ...item, text: bodies[item.text] });
  state.pending = state.pending.map(restore);
  if (state.current) state.current = restore(state.current);
  return state;
}

// Retain a generation even after clearing a run so delayed messages cannot
// recreate a cleared queue. Each mutation is a single conditional SQL write.
export function journal(dir) {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "runs.sqlite"));
  db.exec(
    "PRAGMA busy_timeout=1500; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS runs(session TEXT PRIMARY KEY, generation INTEGER NOT NULL, revision INTEGER NOT NULL, owner TEXT, body TEXT)",
  );
  const read = db.prepare(
    "SELECT generation,revision,body FROM runs WHERE session=?",
  );
  const init = db.prepare(
    "INSERT OR IGNORE INTO runs VALUES (?,0,0,NULL,NULL)",
  );
  const claim = db.prepare(
    "UPDATE runs SET generation=generation+1,revision=revision+1,owner=?,body=? WHERE session=? AND generation=? AND revision=? AND (body IS NULL)=?",
  );
  const update = db.prepare(
    "UPDATE runs SET revision=revision+1,body=?,owner=? WHERE session=? AND generation=? AND revision=? AND owner=?",
  );
  return {
    close: () => db.close(),
    handle({
      session,
      action,
      generation,
      revision,
      owner,
      state,
      expectedRun,
    }) {
      if (!string(session) || session.length > 512) return { error: 400 };
      if (action === "read") {
        const row = read.get(session);
        if (!row) return { generation: 0, revision: 0, state: null };
        const state = unpack(row.body);
        if (state !== null && !valid(state))
          throw Error("Invalid queue record");
        return { generation: row.generation, revision: row.revision, state };
      }
      if (
        !string(owner) ||
        !Number.isSafeInteger(generation) ||
        !Number.isSafeInteger(revision)
      )
        return { error: 400 };
      let result;
      if (action === "recover" || action === "discard") {
        // Capture the very same revision that the user inspected.
        const row = read.get(session);
        if (
          !row?.body ||
          row.generation !== generation ||
          row.revision !== revision ||
          JSON.parse(row.body).runId !== expectedRun
        )
          return { error: 409 };
        result = claim.run(
          action === "discard" ? null : owner,
          action === "discard" ? null : row.body,
          session,
          generation,
          revision,
          0,
        );
        generation++;
      } else if (action === "start") {
        if (!valid(state)) return { error: 400 };
        init.run(session);
        result = claim.run(
          owner,
          pack(state),
          session,
          generation,
          revision,
          1,
        );
        generation++;
      } else if (action === "save" || action === "clear") {
        if (action === "save" && !valid(state)) return { error: 400 };
        result = update.run(
          action === "save" ? pack(state) : null,
          action === "save" ? owner : null,
          session,
          generation,
          revision,
          owner,
        );
      } else return { error: 400 };
      return result.changes === 1
        ? { generation, revision: revision + 1 }
        : { error: 409 };
    },
  };
}
