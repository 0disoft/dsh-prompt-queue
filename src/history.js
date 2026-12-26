import { refreshNative } from "./native-history.js";
// Only numeric queue keys and closed result codes enter the live trace.
// Published summaries omit keys and all links back to sessions or runs.
export function history(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS history_settings(id INTEGER PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS active_steps(slot INTEGER PRIMARY KEY, trace TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS summaries(body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS summary_links(batch TEXT PRIMARY KEY, slot INTEGER UNIQUE, positions TEXT);
 CREATE TRIGGER IF NOT EXISTS unlink_summary AFTER DELETE ON summaries BEGIN DELETE FROM summary_links WHERE slot=OLD.rowid; END`);
  const enabled = () =>
    !!db.prepare("SELECT 1 FROM history_settings WHERE id=1").get();
  function settings(action, scope) {
    if (action === "enable")
      db.exec("INSERT OR IGNORE INTO history_settings VALUES(1)");
    else if (action === "disable")
      db.exec(
        "DELETE FROM summary_links; DELETE FROM history_settings; DELETE FROM summaries; DELETE FROM active_steps",
      );
    else if (action !== "list") return { error: 400 };
    if (enabled() && scope) refreshNative(db, scope);
    return {
      enabled: enabled(),
      items: db
        .prepare("SELECT body FROM summaries ORDER BY rowid DESC LIMIT 20")
        .all()
        .map((x) => {
          const item = JSON.parse(x.body);
          // Older summaries included manual confirmation in completed.
          if (item.steps.some((s) => s.kind === "confirmed")) {
            item.completed = item.steps.filter((s) =>
              ["done", "found", "invalid", "none"].includes(s.kind),
            ).length;
            item.unfinished =
              item.total - item.completed - item.manual - item.auto;
            if (item.end === "finished") item.end = "unknown";
          }
          return item;
        }),
    };
  }
  function publish(body, batch, positions) {
    const { lastInsertRowid } = db
      .prepare("INSERT INTO summaries VALUES(?)")
      .run(JSON.stringify(body));
    if (batch)
      db.prepare("INSERT OR REPLACE INTO summary_links VALUES(?,?,?)").run(
        batch,
        lastInsertRowid,
        JSON.stringify(positions),
      );
    db.exec(
      "DELETE FROM summaries WHERE rowid NOT IN (SELECT rowid FROM summaries ORDER BY rowid DESC LIMIT 20)",
    );
  }
  function reserve(batch) {
    if (enabled())
      db.prepare("INSERT INTO summary_links(batch) VALUES(?)").run(batch);
  }
  function native(batch, count) {
    if (
      !db
        .prepare("SELECT 1 FROM summary_links WHERE batch=? AND slot IS NULL")
        .get(batch)
    )
      return;
    const steps = Array.from({ length: count }, () => ({
      kind: "queued",
      ms: 0,
    }));
    publish(
      {
        mode: "native",
        end: "queued",
        total: count,
        completed: 0,
        manual: 0,
        auto: 0,
        unfinished: count,
        ms: 0,
        steps,
      },
      batch,
      steps.map((_, i) => i),
    );
  }
  function record(slot, action, before, after, result, batch) {
    const now = Date.now();
    const row = db
      .prepare("SELECT trace FROM active_steps WHERE slot=?")
      .get(slot);
    if (!row && action !== "start") return;
    const trace =
      action === "start"
        ? { start: now, recovered: false, steps: [] }
        : JSON.parse(row.trace);
    if (action === "recover") trace.recovered = true;
    const { steps } = trace;
    const get = (key) =>
      steps.find((s) => s.key === key && s.kind === "pending");
    if (after) {
      const items = after.current
        ? [after.current, ...after.pending]
        : after.pending;
      for (const item of items)
        if (!get(item.key))
          steps.push({ key: item.key, kind: "pending", ms: 0 });
      // Ignore inconsistent traces from legacy or incompatible writers.
      if (steps.length !== after.total) {
        db.prepare("DELETE FROM active_steps WHERE slot=?").run(slot);
        return;
      }
      if (after.current) {
        const current = get(after.current.key);
        current.start ??= now;
      }
      if (before) {
        const keys = new Set(items.map((x) => x.key));
        for (const step of steps) {
          if (step.kind !== "pending" || keys.has(step.key)) continue;
          if (step.key === before.current?.key) {
            step.ms = Math.max(0, now - (step.start ?? now));
            step.kind =
              after.completed > before.completed
                ? result === "confirmed"
                  ? "confirmed"
                  : before.current.group
                    ? ["none", "found", "invalid"].includes(result)
                      ? result
                      : "invalid"
                    : "done"
                : "skip";
          } else
            step.kind =
              (after.autoSkipped ?? 0) > (before.autoSkipped ?? 0)
                ? "auto"
                : "skip";
        }
      }
    }
    if (["discard", "clear", "failed"].includes(action)) {
      const records = steps.map(({ kind, ms, start }) => ({
        kind,
        ms: kind === "pending" && start ? Math.max(0, now - start) : ms,
      }));
      const count = (kind) => records.filter((x) => x.kind === kind).length;
      const unfinished = count("pending"),
        manual = count("skip"),
        auto = count("auto");
      const total = records.length,
        completed = total - unfinished - manual - auto - count("confirmed");
      const end =
        action === "failed"
          ? "error"
          : action === "discard"
            ? "discarded"
            : result === "cancel"
              ? "cancelled"
              : result === "stop" || unfinished
                ? "stopped"
                : "finished";
      const body = {
        end,
        recovered: trace.recovered,
        ms: Math.max(0, now - trace.start),
        total,
        completed,
        manual,
        auto,
        unfinished: unfinished + count("confirmed"),
        steps: records,
      };
      if (batch) {
        const positions = before.pending.map((x) => steps.indexOf(get(x.key)));
        if (positions.some((i) => i < 0)) throw Error("Invalid handoff trace");
        body.mode = "transfer";
        body.transferred = positions.length;
        body.end = "queued";
        for (const i of positions) records[i].kind = "queued";
        publish(body, batch, positions);
      } else publish(body);
      if (action !== "failed")
        db.prepare("DELETE FROM active_steps WHERE slot=?").run(slot);
    } else
      db.prepare("INSERT OR REPLACE INTO active_steps VALUES(?,?)").run(
        slot,
        JSON.stringify(trace),
      );
  }
  return { enabled, settings, record, reserve, native };
}
