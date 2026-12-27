import { isTurnContext } from "./host.js";

export function recountSummary(item) {
  item.completed = item.steps.filter((s) =>
    ["done", "none", "found", "invalid"].includes(s.kind),
  ).length;
  item.unfinished = item.total - item.completed - item.manual - item.auto;
}

// Read only the host's retained events. A splice or a wake is not a turn.
export function nativeResults(scope, session, ids) {
  const result = new Map();
  try {
    const agent = scope?.agents?.get(session);
    if (
      agent?.id !== session ||
      !agent.session ||
      scope.sessions?.get(session) !== agent.session
    )
      return result;
    const wanted = new Set(ids);
    for (const m of agent.inbox?.nextTurn ?? []) {
      const id = m.source?.rpcId;
      if (wanted.has(id)) result.set(id, "queued");
    }
    const seen = new Set();
    let turn, request, ambiguous, previous;
    for (const { type, data, seq } of agent.session.snapshotEvents?.(0) ?? []) {
      // Legacy turns may be entirely unnumbered. Never mix modes within a turn.
      if (
        (seq != null || previous != null) &&
        (!Number.isSafeInteger(previous) ||
          !Number.isSafeInteger(seq) ||
          seq !== previous + 1)
      )
        ambiguous = true;
      previous = seq;
      if (type === "turn/start") {
        turn = data.turn;
        request = null;
        ambiguous = false;
      } else if (type === "user/message") {
        const id = data.source?.rpcId;
        if (!id) {
          if (!isTurnContext(data.source)) ambiguous = true;
          continue;
        }
        if (request) ambiguous = true;
        if (wanted.has(id)) {
          if (seen.has(id) || result.get(id) === "queued") {
            ambiguous = true;
            result.set(id, "unknown");
          } else result.set(id, "taken");
          seen.add(id);
        }
        request = id;
      } else if (type === "turn/end") {
        if (
          !ambiguous &&
          turn != null &&
          turn === data.turn &&
          wanted.has(request)
        ) {
          const reason = data.reason?.kind;
          if (reason)
            result.set(
              request,
              reason === "completed" ? "done" : "interrupted",
            );
        }
        turn = request = null;
      }
    }
  } catch {
    /* A closed session leaves unverified turns unresolved. */
  }
  return result;
}

export function refreshNative(db, scope) {
  const groups = new Map();
  for (const row of db
    .prepare(
      `SELECT s.rowid AS slot,s.body,l.positions,b.ids,b.session
    FROM summaries s JOIN summary_links l ON l.slot=s.rowid
    LEFT JOIN native_batches b ON b.id=l.batch`,
    )
    .all()) {
    if (!groups.has(row.session)) groups.set(row.session, []);
    groups.get(row.session).push({ ...row, ids: JSON.parse(row.ids) ?? [] });
  }
  for (const [session, rows] of groups) {
    const proof = nativeResults(
      scope,
      session,
      rows.flatMap((r) => r.ids),
    );
    for (const row of rows) {
      const item = JSON.parse(row.body);
      const positions = JSON.parse(row.positions);
      for (const [i, index] of positions.entries()) {
        const step = item.steps[index];
        if (["done", "interrupted"].includes(step.kind)) continue;
        step.kind = proof.get(row.ids[i]) ?? "unknown";
      }
      const kinds = positions.map((i) => item.steps[i].kind);
      recountSummary(item);
      item.end =
        ["interrupted", "unknown", "taken", "queued"].find((k) =>
          kinds.includes(k),
        ) ?? "finished";
      // Once all native outcomes are final, no session lookup is needed.
      if (
        kinds.every((k) => k === "done" || k === "interrupted") ||
        !row.session
      )
        db.prepare("DELETE FROM summary_links WHERE slot=?").run(row.slot);
      const body = JSON.stringify(item);
      if (body !== row.body)
        db.prepare("UPDATE summaries SET body=? WHERE rowid=?").run(
          body,
          row.slot,
        );
    }
  }
}
