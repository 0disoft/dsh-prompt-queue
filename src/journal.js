import { batchStore } from "./batches.js";
import { history } from "./history.js";
import { dictionary, restoreDictionary, applyDelta } from "./checkpoint.js";
import { MAX_TURNS, RUN_LIMIT, checkpointBytes } from "./wire.js";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const string = (x) => typeof x === "string" && x.trim().length > 0;
const count = (x) => Number.isSafeInteger(x) && x >= 0;
function valid(state) {
  if (
    !state ||
    state.version !== 1 ||
    !string(state.runId) ||
    !string(state.name) ||
    !Array.isArray(state.pending) ||
    state.pending.length > MAX_TURNS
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
        (x.batch === undefined ||
          (count(x.batch) && x.batch > 0 && string(x.batchName))) &&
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

export function pack(state) {
  return JSON.stringify(dictionary(state));
}
export function unpack(body) {
  return restoreDictionary(JSON.parse(body));
}

// Retain a generation even after clearing a run so delayed messages cannot
// recreate a cleared queue. Each mutation is a single conditional SQL write.
export function journal(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "runs.sqlite"));
  try {
    return initialize(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

/** @param {DatabaseSync} db */
export function initialize(db) {
  db.exec(
    "PRAGMA busy_timeout=1500; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS runs(session TEXT PRIMARY KEY, generation INTEGER NOT NULL, revision INTEGER NOT NULL, owner TEXT, body TEXT)",
  );
  const read = db.prepare(
    "SELECT rowid AS slot,generation,revision,owner,body FROM runs WHERE session=?",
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
  const summaries = history(db);
  function mutate(
    {
      session,
      action,
      generation,
      revision,
      owner,
      state,
      expectedRun,
      encoding,
      result: verdict = "",
    },
    batch,
  ) {
    if (!string(session) || session.length > 512) return { error: 400 };
    if (action === "read") {
      const row = read.get(session);
      if (!row) return { patches: 1, generation: 0, revision: 0, state: null };
      const state = unpack(row.body);
      if (state !== null && !valid(state)) throw Error("Invalid queue record");
      return {
        patches: 1,
        generation: row.generation,
        revision: row.revision,
        state,
      };
    }
    if (
      !string(owner) ||
      !Number.isSafeInteger(generation) ||
      !Number.isSafeInteger(revision)
    )
      return { error: 400 };
    const track = summaries.enabled();
    const row =
      (track && action !== "start") ||
      encoding === "delta" ||
      ["failed", "recover", "discard"].includes(action)
        ? read.get(session)
        : null;
    let previous;
    if (encoding !== undefined) {
      try {
        if (encoding === "dictionary" && action === "start") {
          state = restoreDictionary(state);
        } else if (encoding === "delta" && action === "save") {
          if (
            !row?.body ||
            row.owner !== owner ||
            row.generation !== generation ||
            row.revision !== revision
          )
            return { error: 409 };
          previous = unpack(row.body);
          state = applyDelta(previous, state);
        } else return { error: 400 };
        if (!valid(state)) return { error: 400 };
        const chars = state.pending.reduce(
          (sum, item) => sum + item.text.length,
          state.current?.text.length ?? 0,
        );
        if (chars > RUN_LIMIT || checkpointBytes(state) > RUN_LIMIT)
          return { error: 413 };
      } catch {
        return { error: 400 };
      }
    }
    let result;
    if (action === "failed") {
      if (
        !row?.body ||
        row.owner !== owner ||
        row.generation !== generation ||
        row.revision !== revision
      )
        return { error: 409 };
    } else if (action === "recover" || action === "discard") {
      // Capture the very same revision that the user inspected.
      if (
        typeof row?.body !== "string" ||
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
      result = claim.run(owner, pack(state), session, generation, revision, 1);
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
    if (result && result.changes !== 1) return { error: 409 };
    if (track) {
      // A successful conditional update keeps the same slot. Reuse its
      // snapshots while this transaction still owns the write lock.
      const slot =
        row?.slot ??
        db
          .prepare("SELECT rowid AS slot FROM runs WHERE session=?")
          .get(session)?.slot;
      if (slot == null) throw Error("Missing queue slot");
      const before = previous ?? (row?.body ? unpack(row.body) : null);
      const after =
        action === "start" || action === "save"
          ? state
          : action === "recover" || action === "failed"
            ? before
            : null;
      summaries.record(slot, action, before, after, verdict, batch);
    }
    return {
      generation,
      revision: action === "failed" ? revision : revision + 1,
    };
  }
  const batches = batchStore(db, mutate, summaries);
  return {
    native: batches.submit,
    // The caller owns the profile transaction and installs live states only
    // after the receipt and all checkpoint writes commit together.
    reserve(message) {
      if (
        !db.isTransaction ||
        message.action !== "save" ||
        batches.blocked(message.session)
      )
        return { error: 409 };
      return mutate(message);
    },
    blocked: batches.blocked,
    close: () => db.close(),
    handle(message, scope) {
      const { action, operation } = message;
      if (action === "read" && operation !== "history") {
        const record = mutate(message);
        return summaries.enabled() ? { ...record, summaries: true } : record;
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        const response =
          operation === "history"
            ? summaries.settings(action, scope)
            : batches.blocked(message.session)
              ? { error: 409 }
              : mutate(message);
        db.exec(response.error ? "ROLLBACK" : "COMMIT");
        return response;
      } catch (error) {
        // SQLite may already have rolled back the transaction on failure.
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
