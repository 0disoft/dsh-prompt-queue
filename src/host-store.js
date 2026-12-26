import { checkpointWriter } from "./dispatch.js";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { initialize, unpack, pack } from "./journal.js";
import { HOLD, checkpointBytes, RUN_LIMIT } from "./wire.js";

export const fingerprint = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const conflict = (status, message = "Queue state changed") =>
  Object.assign(Error(message), { status });

function migrate(old, db, records) {
  const exists = (name) =>
    old
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(name);
  const runs = exists("runs")
    ? old.prepare("SELECT rowid AS slot,* FROM runs ORDER BY rowid").all()
    : [];
  const batches = exists("native_batches")
    ? old.prepare("SELECT * FROM native_batches ORDER BY id").all()
    : [];
  const digest = fingerprint([runs, batches]);
  const saved = db.prepare("SELECT legacy FROM migration").get();
  if (saved) {
    if (saved.legacy !== digest)
      throw conflict(
        423,
        "Legacy queue changed. Reconcile 0.x runs before switching.",
      );
    return;
  }
  if (
    batches.some((row) => !["done", "dismissed"].includes(row.phase)) ||
    runs.some((row) => row.body && unpack(row.body)?.current)
  )
    throw conflict(423, "Resolve pending requests in 0.x before switching.");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of runs) {
      const state = unpack(row.body);
      if (state) {
        state.reason =
          state.reason === HOLD.review ? HOLD.review : HOLD.recovery;
        state.phase = "paused";
        state.autoResume = false;
        delete state.anchor;
      }
      db.prepare(
        "INSERT INTO runs(rowid,session,generation,revision,owner,body) VALUES(?,?,?,?,NULL,?)",
      ).run(
        row.slot,
        row.session,
        row.generation,
        row.revision,
        state ? pack(state) : null,
      );
      records.handle({ action: "read", session: row.session });
    }
    for (const table of [
      "native_batches",
      "history_settings",
      "active_steps",
      "summaries",
    ]) {
      if (!exists(table)) continue;
      const columns = db
        .prepare("PRAGMA table_info(" + table + ")")
        .all()
        .map((c) => String(c.name));
      if (table === "summaries") columns.unshift("rowid");
      const insert = db.prepare(
        "INSERT INTO " +
          table +
          "(" +
          columns.join(",") +
          ") VALUES(" +
          columns.map(() => "?").join(",") +
          ")",
      );
      for (const row of old
        .prepare("SELECT " + columns.join(",") + " FROM " + table)
        .all()) {
        // Imported summaries are snapshots. Never follow old batch links in v2.
        if (table === "summaries")
          row.body = JSON.stringify({
            ...JSON.parse(String(row.body)),
            legacy: true,
          });
        insert.run(...columns.map((k) => row[k]));
      }
    }
    db.prepare("INSERT INTO migration VALUES(?)").run(digest);
    db.exec("PRAGMA user_version=2;COMMIT");
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
}

// This index is a projection of durable receipts. Its first row identifies
// the end of the contiguous acknowledged prefix, even with out-of-order replies.
// Never infer an outcome for a hole or reissue it after restart.
export function pendingReceipts(db) {
  db.exec(
    "CREATE INDEX IF NOT EXISTS pending_commands ON commands(result) WHERE result IS NULL",
  );
  const first = db
    .prepare(
      "SELECT rowid AS seq FROM commands WHERE result IS NULL ORDER BY rowid LIMIT 1",
    )
    .get();
  if (!first) return new Map();
  const cursor = first.seq - 1;
  const rows = db
    .prepare(
      "SELECT id,digest,created,result FROM commands WHERE result IS NULL AND rowid>? ORDER BY rowid",
    )
    .iterate(cursor);
  const pending = new Map();
  for (const row of rows) pending.set(row.id, row);
  return pending;
}

// The legacy writer lock also fences sibling hosts. An expired browser
// heartbeat alone is never sufficient proof that another process is dead.
export function openExecution(dir, optimize = false) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const legacy = new DatabaseSync(join(dir, "runs.sqlite"));
  let db;
  try {
    try {
      legacy.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN IMMEDIATE");
    } catch (error) {
      // SQLite extended result codes retain the primary code in the low byte.
      const primary = error?.errcode & 0xff;
      if (primary !== 5 && primary !== 6) throw error; // BUSY or LOCKED
      throw conflict(423, "Another host owns this profile");
    }
    db = new DatabaseSync(join(dir, "runs-v2.sqlite"));
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (version !== 0 && version !== 2)
      throw conflict(423, "Unsupported execution database");
    const records = initialize(db);
    db.exec(`CREATE TABLE IF NOT EXISTS migration(legacy TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,digest TEXT NOT NULL,created INTEGER NOT NULL,result TEXT);
    CREATE INDEX IF NOT EXISTS command_time ON commands(created);
    CREATE TABLE IF NOT EXISTS run_events(
      slot INTEGER NOT NULL,revision INTEGER NOT NULL,generation INTEGER NOT NULL,
      step INTEGER,rpc TEXT,phase TEXT,PRIMARY KEY(slot,revision));
    CREATE TRIGGER IF NOT EXISTS record_transition AFTER UPDATE ON runs WHEN NEW.body IS NOT NULL BEGIN
      INSERT INTO run_events VALUES(NEW.rowid,NEW.revision,NEW.generation,
        json_extract(NEW.body,'$.current.key'),json_extract(NEW.body,'$.requestId'),json_extract(NEW.body,'$.phase'));
    END;
    CREATE TRIGGER IF NOT EXISTS retire_transitions AFTER UPDATE ON runs WHEN NEW.body IS NULL BEGIN
      DELETE FROM run_events WHERE slot=NEW.rowid;
    END;`);
    migrate(legacy, db, records);
    const command = db.prepare("SELECT * FROM commands WHERE id=?");
    const unresolved = optimize ? pendingReceipts(db) : new Map();
    return {
      db,
      records,
      receipt(id, oldest) {
        const prior = unresolved.get(id);
        if (prior && prior.created >= oldest) return prior;
        unresolved.delete(id);
        return command.get(id);
      },
      close() {
        try {
          records.close();
        } finally {
          legacy.close();
        }
      },
      history(msg, scope) {
        if (msg.action === "disable") {
          for (const table of [
            "summary_links",
            "history_settings",
            "summaries",
            "active_steps",
          ]) {
            if (
              legacy
                .prepare(
                  "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                )
                .get(table)
            )
              legacy.exec("DELETE FROM " + table);
          }
          legacy.exec("COMMIT; BEGIN IMMEDIATE");
        }
        return records.handle(msg, scope);
      },
    };
  } catch (e) {
    db?.close();
    legacy.close();
    throw e;
  }
}

// Keep the state-machine checkpoint codec private. No client can choose
// ownership, supply a checkpoint, or authorise a transfer by sending a body.
export function hostStore(records, scope, transferIds, db, optimize = false) {
  const enqueue = checkpointWriter(db, records);
  const ownership = db.prepare(
    "SELECT 1 FROM runs WHERE session=? AND owner=? AND generation=? AND revision=? AND body IS NOT NULL",
  );
  const held = new Set();
  function post(message) {
    if (message.state && checkpointBytes(message.state) > RUN_LIMIT)
      throw conflict(413);
    const result = records.handle(message, scope);
    if (result.error) throw conflict(result.error);
    return result;
  }
  const read = (session) => post({ session, action: "read" });
  async function acquire(session, record, action, state) {
    if (held.has(session)) throw conflict(423);
    const expected = record ?? read(session);
    if (!record && expected.state) throw conflict(409);
    const owner = randomUUID();
    let { generation, revision } = expected;
    let grouped = false;
    function update(response) {
      generation = response.generation;
      revision = response.revision;
    }
    function write(action, state, result) {
      const message = {
        session,
        owner,
        action,
        generation,
        revision,
        expectedRun: record?.state?.runId,
        state,
        result,
      };
      if (grouped && action === "save") {
        if (checkpointBytes(state) > RUN_LIMIT) throw conflict(413);
        return enqueue(message).then(update);
      }
      update(post(message));
    }
    write(action, state, undefined);
    held.add(session);
    return {
      write,
      stage(state, expected) {
        if (
          revision !== expected ||
          !held.has(session) ||
          !ownership.get(session, owner, generation, revision)
        )
          throw conflict(409);
        if (checkpointBytes(state) > RUN_LIMIT) throw conflict(413);
        return {
          message: {
            session,
            owner,
            generation,
            revision,
            action: "save",
            state,
          },
          accept() {
            grouped = optimize;
            revision++;
          },
        };
      },
      verify() {
        if (
          !held.has(session) ||
          !ownership.get(session, owner, generation, revision)
        )
          throw conflict(423);
      },
      release: () => held.delete(session),
      failed: expected.summaries
        ? () => write("failed", undefined, undefined)
        : undefined,
      transfer(count) {
        const batchId = transferIds.get(session);
        if (!batchId) throw conflict(409);
        const result = records.native(scope, {
          session,
          owner,
          generation,
          revision,
          action: "transfer",
          count,
          batchId,
        });
        if (result.error) throw conflict(result.error);
        return result;
      },
    };
  }
  return {
    read,
    acquire,
    held: (session) => held.has(session),
    async discard(id, record) {
      const h = await acquire(id, record, "discard", undefined);
      h.release();
    },
  };
}
