import { conflict, fingerprint } from "./host-store.js";
import { HOLD } from "./wire.js";

const retention = 7 * 86400000;

export function initializeReservations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS reservations(
    id TEXT PRIMARY KEY, digest TEXT NOT NULL, targets TEXT NOT NULL,
    created INTEGER NOT NULL, result TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS reservation_time ON reservations(created);
    CREATE TABLE IF NOT EXISTS reservation_settings(
      id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL);`);
  // Removed batches disappear from checkpoints but their receipts remain queryable.
  // Keep new batch IDs above every ID still referenced by those receipts.
  return db
    .prepare(
      "SELECT coalesce(max(b.value), 0) AS serial FROM reservations r, json_each(r.result, '$.batches') b WHERE r.created >= ?",
    )
    .get(Date.now() - retention).serial;
}

export function reservations({
  db,
  records,
  queue,
  watches,
  busy,
  confirmed,
  validKey,
}) {
  const read = db.prepare(
    "SELECT revision,json_extract(body,'$.runId') AS runId FROM runs WHERE session=?",
  );
  const enabled = () =>
    db.prepare("SELECT enabled FROM reservation_settings WHERE id=1").get()
      ?.enabled !== 0;
  function allowed(session, clientId) {
    const run = queue.get(session);
    return (
      run?.active && (run.sharedReview || watches.get(session)?.has(clientId))
    );
  }
  function list(clientId) {
    return {
      enabled: enabled(),
      sessions: queue
        .activeIds()
        .filter((session) => allowed(session, clientId))
        .map((session) => ({
          session,
          name: queue.get(session).name,
          free: queue.get(session).free,
          ...read.get(session),
        })),
    };
  }
  function report(targets, result, clientId) {
    return {
      accepted: true,
      added: result.added,
      results: targets.map(({ session, runId }, i) => {
        if (!allowed(session, clientId) || read.get(session)?.runId !== runId)
          return "inactive";
        const run = queue.get(session);
        const batch = result.batches[i];
        if (run.current?.batch === batch) return "running";
        if (!run.pending.some((item) => item.batch === batch))
          return "inactive";
        if (run.reason === HOLD.review) return "review";
        return run.reason ? "held" : "queued";
      }),
    };
  }
  function prepare(target, clientId, plan, offset) {
    const { session, runId, revision } = target;
    if (!allowed(session, clientId)) return { reason: "access" };
    const run = queue.get(session);
    const current = read.get(session);
    const info = {
      free: run.free,
      waiting: run.pending.length,
      review: run.reason === HOLD.review,
    };
    if (
      !current?.runId ||
      current.runId !== runId ||
      current.revision !== revision
    )
      return { ...info, reason: "changed" };
    if (plan.items.length > run.free) return { ...info, reason: "capacity" };
    if (busy.has(session) || !run.canAppend || records.blocked(session))
      return { ...info, reason: "busy" };
    try {
      const staged = queue.stageAppend(session, plan, offset, revision);
      return staged ? { ...info, staged } : { ...info, reason: "busy" };
    } catch (error) {
      return {
        ...info,
        reason:
          error.status === 409
            ? "changed"
            : error.status === 413 || error instanceof RangeError
              ? "size"
              : "invalid",
      };
    }
  }
  // Synchronous from final validation to installation. No DSH RPC or
  // browser callback may run while the SQLite transaction is open.
  return function bundle({ clientId, payload }) {
    const { mode, id, targets, created } = payload ?? {};
    if (mode === "list") return list(clientId);
    if (mode === "settings") {
      if (typeof payload.enabled !== "boolean") throw conflict(400);
      db.prepare("INSERT OR REPLACE INTO reservation_settings VALUES(1,?)").run(
        Number(payload.enabled),
      );
      return list(clientId);
    }
    if (
      !["preview", "reserve", "receipt"].includes(mode) ||
      !Array.isArray(targets) ||
      targets.length < 2 ||
      targets.some(
        (x) =>
          typeof x?.session !== "string" ||
          !x.session.trim() ||
          x.session.length > 512 ||
          !validKey(x.runId) ||
          !Number.isSafeInteger(x.revision) ||
          x.revision < 1,
      ) ||
      new Set(targets.map((x) => x.session)).size !== targets.length
    )
      throw conflict(400);
    const targetHash = fingerprint(targets);
    const digest = mode === "reserve" ? fingerprint(payload) : null;
    if (mode !== "preview") {
      if (!validKey(id)) throw conflict(400);
      const old = db.prepare("SELECT * FROM reservations WHERE id=?").get(id);
      if (old) {
        if (old.created < Date.now() - retention) throw conflict(410);
        if (old.targets !== targetHash || (digest && digest !== old.digest))
          throw conflict(409);
        return report(targets, JSON.parse(old.result), clientId);
      }
      if (mode === "receipt") return { accepted: false };
      if (!Number.isSafeInteger(created) || created > Date.now() + 60000)
        throw conflict(400);
      if (created < Date.now() - retention) throw conflict(410);
    }
    if (!enabled()) throw conflict(409);
    const plan = confirmed(payload.plan);
    const commit = mode === "reserve";
    if (commit) db.exec("BEGIN IMMEDIATE");
    try {
      const proposals = targets.map((target, index) =>
        prepare(target, clientId, plan, index * plan.items.length),
      );
      const writes = proposals.flatMap((p) =>
        "staged" in p ? [p.staged] : [],
      );
      if (!commit || writes.length !== targets.length) {
        if (commit) db.exec("ROLLBACK");
        return {
          accepted: false,
          details: proposals.map((p) => {
            if (!("staged" in p)) return p;
            const { staged, ...info } = p;
            return info;
          }),
        };
      }
      const result = {
        added: plan.items.length,
        batches: writes.map((x) => x.batch),
      };
      for (const staged of writes) {
        const response = records.reserve(staged.message);
        if (response.error) throw conflict(response.error);
      }
      db.prepare("DELETE FROM reservations WHERE created<?").run(
        Date.now() - retention,
      );
      db.prepare("INSERT INTO reservations VALUES(?,?,?,?,?)").run(
        id,
        digest,
        targetHash,
        created,
        JSON.stringify(result),
      );
      db.exec("COMMIT");
      for (const staged of writes) staged.install();
      for (const staged of writes) staged.publish();
      return report(targets, result, clientId);
    } catch (error) {
      if (commit && db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  };
}
