import { createHash, randomUUID } from "node:crypto";
import { canTransfer, MAX_TURNS } from "./wire.js";
import { nativeHost } from "./native-host.js";

const retention = 7 * 24 * 60 * 60 * 1000;
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const validId = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const validTexts = (texts) =>
  Array.isArray(texts) &&
  texts.length > 0 &&
  texts.length <= MAX_TURNS &&
  texts.every((t) => typeof t === "string" && t.trim());

// Reservations survive a rollback of the later transaction that touches DSH.
// Never persist a second copy of the prompts. Array order maps each RPC to a turn.
export function batchStore(db, mutate, summaries) {
  db.exec(`CREATE TABLE IF NOT EXISTS native_batches(
    id TEXT PRIMARY KEY, session TEXT NOT NULL, fingerprint TEXT NOT NULL,
    ids TEXT NOT NULL, phase TEXT NOT NULL, created INTEGER NOT NULL,
    generation INTEGER, revision INTEGER, owner TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS native_open ON native_batches(session)
      WHERE phase IN ('reserved','waking');
    CREATE INDEX IF NOT EXISTS native_expiry ON native_batches(created);
    CREATE TRIGGER IF NOT EXISTS expire_summary_link AFTER DELETE ON native_batches BEGIN
      DELETE FROM summary_links WHERE batch=OLD.id AND slot IS NULL;
      UPDATE summary_links SET batch=NULL WHERE batch=OLD.id;
    END`);
  const get = db.prepare("SELECT * FROM native_batches WHERE id=?");
  const pending = db.prepare(
    "SELECT * FROM native_batches WHERE session=? AND phase IN ('reserved','waking')",
  );
  const change = db.prepare("UPDATE native_batches SET phase=? WHERE id=?");
  const remove = db.prepare("DELETE FROM native_batches WHERE id=?");
  const insert = db.prepare(
    "INSERT INTO native_batches VALUES (?,?,?,?,'reserved',?,?,?,?)",
  );
  const expire = db.prepare(
    "DELETE FROM native_batches WHERE created<? AND phase IN ('done','dismissed')",
  );
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      db.exec("COMMIT");
      return value;
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw e;
    }
  }
  function complete(row) {
    if (row.owner !== null) {
      const result = mutate(
        {
          session: row.session,
          action: "clear",
          owner: row.owner,
          generation: row.generation,
          revision: row.revision,
        },
        row.id,
      );
      if (result.error) throw Error("Stale handoff");
    } else summaries.native(row.id, JSON.parse(row.ids).length);
    change.run("waking", row.id);
  }
  function resolve(host, row, action) {
    const ids = JSON.parse(row.ids);
    const unknown = { batchId: row.id, status: "unknown" };
    const accepted = { added: ids.length };
    if (row.phase === "done") return accepted;
    if (row.phase === "dismissed") return { status: "dismissed" };
    const proof = host.evidence(ids);
    if (row.phase === "reserved") {
      if (proof === "unknown") {
        if (action !== "acknowledge") return unknown;
        // Explicitly retire the uncertain batch. Never reinsert it or put
        // transferred turns back into the advanced queue.
        complete(row);
        change.run("dismissed", row.id);
        return { status: "dismissed" };
      }
      complete(row);
    }
    if (action === "acknowledge" || proof === "accepted") {
      change.run("done", row.id);
      return accepted;
    }
    return { ...unknown, status: "wake", added: ids.length };
  }
  function submit(scope, data) {
    const { session, action = "submit", texts, batchId } = data;
    const transfer = action === "transfer";
    const query = ["status", "wake", "acknowledge"].includes(action);
    if (
      typeof session !== "string" ||
      !session.trim() ||
      session.length > 512 ||
      (batchId !== undefined && !validId(batchId)) ||
      (action !== "status" && query && !batchId) ||
      (!query && !transfer && (action !== "submit" || !validTexts(texts))) ||
      (transfer &&
        (!Number.isSafeInteger(data.generation) ||
          !Number.isSafeInteger(data.revision) ||
          typeof data.owner !== "string" ||
          !data.owner.trim() ||
          texts !== undefined))
    )
      return { error: 400 };

    const host = nativeHost(scope, session);
    const id = batchId ?? randomUUID(); // legacy callers have no retry token
    const fingerprint = query
      ? null
      : digest(
          transfer
            ? [
                id,
                action,
                data.owner,
                data.generation,
                data.revision,
                data.count,
              ]
            : [id, action, texts],
        );
    let payload;
    const result = transaction(() => {
      expire.run(Date.now() - retention);
      const row = query && !batchId ? pending.get(session) : get.get(id);
      if (row) {
        if (
          row.session !== session ||
          (!query && row.fingerprint !== fingerprint)
        )
          return { error: 422 };
        return resolve(host, row, action);
      }
      if (query) {
        if (action === "acknowledge") {
          // Fence an in-flight submission that has not reached the server yet.
          if (pending.get(session)) return { error: 423 };
          insert.run(id, session, "", "[]", Date.now(), null, null, null);
          change.run("dismissed", id);
          return { status: "dismissed" };
        }
        return { status: "missing" };
      }
      const prior = pending.get(session);
      if (prior) return { status: "blocked", batchId: prior.id };
      const saved = mutate({ action: "read", session });
      if (saved.error) return saved;
      if (transfer) {
        if (
          !saved.state ||
          !canTransfer(saved.state) ||
          saved.generation !== data.generation ||
          saved.revision !== data.revision ||
          db.prepare("SELECT owner FROM runs WHERE session=?").get(session)
            ?.owner !== data.owner
        )
          return { error: 423 };
        payload = saved.state.pending.map((item) => item.text);
        if (data.count !== undefined && data.count !== payload.length)
          return { error: 422 };
      } else {
        if (saved.state) return { error: 423 };
        payload = texts;
      }
      const rejection = host.capacity(payload.length);
      if (rejection) return rejection;
      if (!transfer) summaries.reserve(id);
      const ids = payload.map(() => randomUUID());
      insert.run(
        id,
        session,
        fingerprint,
        JSON.stringify(ids),
        Date.now(),
        transfer ? data.generation : null,
        transfer ? data.revision : null,
        transfer ? data.owner : null,
      );
      return null;
    });
    if (result) {
      if (action === "wake" && result.status === "wake")
        return wake(host, id, true);
      return result;
    }
    // Fence concurrent recovery and check capacity again immediately before splice.
    const inserted = transaction(() => {
      const row = get.get(id);
      if (row?.phase !== "reserved") return { error: 423 };
      const ids = JSON.parse(row.ids);
      const rejection = host.insert(payload, ids);
      if (rejection) {
        remove.run(id);
        return rejection;
      }
      if (host.evidence(ids) === "unknown")
        return { batchId: id, status: "unknown" };
      complete(row);
      return null;
    });
    return inserted ?? wake(host, id, false);
  }
  function wake(host, id, retry) {
    return transaction(() => {
      const row = get.get(id);
      const ids = JSON.parse(row.ids);
      if (row.phase === "done") return { added: ids.length };
      if (row.phase !== "waking") return { error: 423 };
      try {
        if (host.wake(ids, retry)) {
          change.run("done", id);
          return { added: ids.length };
        }
      } catch {}
      return { status: "wake", batchId: id, added: ids.length };
    });
  }
  return {
    submit,
    blocked: (session) => typeof session === "string" && !!pending.get(session),
  };
}
