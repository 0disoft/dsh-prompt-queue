import { setImmediate as settle } from "node:timers/promises";
import { profileDispatch } from "./dispatch.js";
import { initializeReservations, reservations } from "./reservations.js";
import { createQueue } from "./runner.js";
import { hostSessions } from "./host-sessions.js";
import {
  openExecution,
  hostStore,
  fingerprint,
  conflict,
} from "./host-store.js";
import { HOLD, MAX_TURNS } from "./wire.js";

const ttl = 7 * 86400000;
const validKey = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
function confirmed(plan) {
  if (
    typeof plan?.name !== "string" ||
    !plan.name.trim() ||
    !Array.isArray(plan.items) ||
    !plan.items.length ||
    plan.items.length > MAX_TURNS
  )
    throw conflict(400);
  const items = plan.items.map((item) => {
    if (
      typeof item?.text !== "string" ||
      !item.text.trim() ||
      (item.group != null &&
        (!Number.isSafeInteger(item.group) ||
          item.group < 1 ||
          item.group > MAX_TURNS)) ||
      (item.review != null && typeof item.review !== "boolean") ||
      (item.reviewName != null && typeof item.reviewName !== "string") ||
      (item.task &&
        [item.task.title, item.task.list].some((x) => typeof x !== "string")) ||
      (item.origin &&
        [item.origin.row, item.origin.part, item.origin.iteration].some(
          (x) => !Number.isSafeInteger(x) || x < 1,
        ))
    )
      throw conflict(400);
    const { text, origin, task, reviewName, review, group, detached } = item;
    return {
      text,
      origin,
      task,
      reviewName,
      review: !!review,
      group,
      detached,
    };
  });
  return { name: plan.name, items };
}

export function executionHost(dir, scope) {
  const optimize = process.env.PQ_PROFILE_DISPATCH !== "0";
  const storage = openExecution(dir, optimize);
  try {
    return initializeHost(storage, scope, optimize);
  } catch (error) {
    try {
      storage.close();
    } catch (cleanup) {
      throw new AggregateError(
        [error, cleanup],
        "Execution host initialization and cleanup failed",
      );
    }
    throw error;
  }
}

function initializeHost(storage, scope, optimize) {
  const { db, records } = storage;
  const transfers = new Map(),
    waits = new Map(),
    watches = new Map(),
    busy = new Set();
  const store = hostStore(records, scope, transfers, db, optimize);
  let closed = false;
  function beforeNext(session, signal) {
    return new Promise((resolve) => {
      function release() {
        waits.delete(session);
        signal.removeEventListener("abort", release);
        resolve(undefined);
      }
      waits.set(session, release);
      signal.addEventListener("abort", release, { once: true });
    });
  }
  const queue = createQueue(
    hostSessions(scope, beforeNext, optimize ? profileDispatch() : undefined),
    store,
    initializeReservations(db),
  );
  const bundle = reservations({
    db,
    records,
    queue,
    watches,
    busy,
    confirmed,
    validKey,
  });
  function disconnect(id, clientId = undefined) {
    const clients = watches.get(id);
    if (!clients) return;
    for (const [key, watcher] of clients) {
      if (clientId !== undefined && key !== clientId) continue;
      clearTimeout(watcher.timer);
      watcher.close?.();
      clients.delete(key);
    }
    if (clients.size) return;
    watches.delete(id);
    const run = queue.get(id);
    // A shared gate stays on the host without granting unattended execution.
    if (!run?.background && !(run?.sharedReview && run.reason === HOLD.review))
      queue.detach(id);
  }
  function heartbeat(id, clientId, auto = false) {
    const clients = watches.get(id) ?? new Map();
    if (clients.size && !clients.has(clientId) && !queue.get(id)?.sharedReview)
      return;
    const watcher = clients.get(clientId) ?? {};
    clearTimeout(watcher.timer);
    watcher.timer = setTimeout(() => disconnect(id, clientId), 15000);
    watcher.timer.unref();
    clients.set(clientId, watcher);
    watches.set(id, clients);
    if (auto && !watcher.close && !queue.get(id)?.active) {
      queue.forget(id);
      watcher.close = queue.watchResume(id);
    }
  }
  const snapshots = new WeakMap();
  const gates = new Map();
  // Every journal write advances revision. Check it in the same statement
  // and skip parsing the checkpoint only for a host-observed match.
  const cursors = new Map();
  const cursor = db.prepare(
    "SELECT revision, CASE WHEN revision=? THEN ? ELSE json_extract(body,'$.runId') END AS runId FROM runs WHERE session=?",
  );
  function view(id) {
    const cached = cursors.get(id);
    const row = cursor.get(cached?.revision ?? null, cached?.runId ?? null, id);
    if (!row?.runId) cursors.delete(id);
    else if (row.revision !== cached?.revision) {
      if (!cached && cursors.size >= 256)
        cursors.delete(cursors.keys().next().value);
      cursors.set(id, row);
    }
    const run = queue.get(id) ?? null;
    if (run && !snapshots.has(run)) snapshots.set(run, crypto.randomUUID());
    if (
      run?.sharedReview &&
      run.reason === HOLD.review &&
      run.pending.length &&
      row?.runId
    ) {
      const prior = gates.get(id);
      const stepId = run.pending[0].key;
      if (
        prior?.runId !== row.runId ||
        prior.revision !== row.revision ||
        prior.stepId !== stepId
      )
        gates.set(id, {
          runId: row.runId,
          revision: row.revision,
          stepId,
          gateId: crypto.randomUUID(),
        });
    } else gates.delete(id);
    return {
      gate: gates.get(id) ?? null,
      revision: row?.revision ?? 0,
      runId: row?.runId ?? null,
      run,
      snapshot: run ? snapshots.get(run) : null,
    };
  }
  // Retain only weak references to prior projections. A missing baseline,
  // a different execution or a skipped revision always gets a full view.
  const projections = new Map();
  function project(data, state) {
    const { run, revision, runId, snapshot } = state;
    if (!run?.sharedReview || data.sync !== true) {
      if (snapshot && snapshot === data.snapshot) delete state.run;
      return state;
    }
    const prior = projections.get(data.snapshot);
    if (!projections.has(snapshot)) {
      if (projections.size >= 256)
        projections.delete(projections.keys().next().value);
      projections.set(snapshot, { runId, revision, ref: new WeakRef(run) });
    }
    const base = prior?.ref.deref();
    if (
      base &&
      prior.runId === runId &&
      prior.revision === data.since &&
      (revision === data.since || revision === data.since + 1)
    ) {
      delete state.run;
      if (snapshot !== data.snapshot) {
        const patch = {};
        for (const [key, value] of Object.entries(run)) {
          if (base[key] === value) continue;
          if (
            key === "pending" &&
            base.pending.length === value.length &&
            value.every((item, i) => base.pending[i] === item)
          )
            continue;
          patch[key] = value ?? null;
        }
        state.delta = { from: data.since, base: data.snapshot, patch };
      }
    }
    return state;
  }
  async function mutate(id, data) {
    const { action, payload, expectedRevision, runId } = data;
    const saved = store.read(id);
    if (
      saved.revision !== expectedRevision ||
      runId !== (saved.state?.runId ?? null)
    )
      throw conflict(409);
    const active = queue.get(id)?.active;
    if (action === "start") {
      if (
        (payload?.autoResume !== undefined &&
          typeof payload.autoResume !== "boolean") ||
        (payload?.background !== undefined &&
          typeof payload.background !== "boolean") ||
        (payload?.sharedReview !== undefined &&
          typeof payload.sharedReview !== "boolean")
      )
        throw conflict(400);
      if (active || saved.state) throw conflict(409);
      const done = queue.start(
        id,
        confirmed(payload?.plan),
        undefined,
        undefined,
        payload?.autoResume === true,
        payload?.background === true,
        payload?.sharedReview === true,
      );
      await settle();
      if (!queue.get(id)?.active) {
        const result = await done;
        throw conflict(409, result?.status);
      }
    } else if (action === "recover" || action === "discard") {
      if (active || !saved.state) throw conflict(409);
      const record = await queue.inspect(id);
      if (
        !record ||
        record.revision !== expectedRevision ||
        record.result !== payload?.result
      )
        throw conflict(409);
      if (
        action === "recover" &&
        (!["done", "skip"].includes(payload.decision) ||
          (payload.decision === "skip" && record.result !== "unknown"))
      )
        throw conflict(400);
      if (action === "discard") await queue.discard(id, record);
      else await queue.admitRecovery(id, record, payload.decision);
    } else {
      if (!active) throw conflict(409);
      switch (action) {
        case "disableSharing":
          if (!queue.disableSharing(id)) throw conflict(409);
          for (const key of watches.get(id)?.keys() ?? [])
            if (key !== data.clientId) disconnect(id, key);
          break;
        case "disableBackground":
          if (!queue.get(id).background) throw conflict(409);
          queue.disableBackground(id);
          break;
        case "pause":
          queue.pause(id);
          break;
        case "approve": {
          const { gate, run } = view(id);
          if (
            !gate ||
            run.current ||
            !payload ||
            gate.gateId !== payload.gateId ||
            gate.stepId !== payload.stepId ||
            gate.runId !== payload.runId ||
            gate.revision !== payload.revision ||
            !queue.resume(id)
          )
            throw conflict(409);
          break;
        }
        case "resume":
          if (
            queue.get(id).sharedReview &&
            queue.get(id).reason === HOLD.review
          )
            throw conflict(409);
          if (!queue.resume(id)) throw conflict(409);
          break;
        case "stop":
          if (payload?.gateId && payload.gateId !== view(id).gate?.gateId)
            throw conflict(409);
          queue.stop(id);
          break;
        case "cancel":
          if (!queue.get(id).canCancel) throw conflict(409);
          await queue.cancel(id);
          break;
        case "append":
          if (!queue.append(id, confirmed(payload?.plan)))
            throw conflict(409, queue.get(id).notice);
          break;
        case "change":
          if (!queue.change(id, payload?.key, payload?.action, payload?.value))
            throw conflict(409, queue.get(id).notice);
          break;
        case "transfer":
          if (!validKey(data.batchId)) throw conflict(400);
          transfers.set(id, data.batchId);
          try {
            return await queue.transfer(id);
          } finally {
            transfers.delete(id);
          }
        default:
          throw conflict(400);
      }
    }
    await queue.flush(id);
    await settle();
    const next = store.read(id);
    return { revision: next.revision, runId: next.state?.runId ?? null };
  }
  async function execute(data) {
    if (closed) throw conflict(503);
    const { session: id, action, commandId } = data;
    if (typeof id !== "string" || !id.trim() || id.length > 512)
      throw conflict(400);
    if (data.operation === "native") {
      if (
        !["submit", "status", "acknowledge", "wake"].includes(
          action ?? "submit",
        ) ||
        (action !== "status" && !validKey(data.batchId))
      )
        throw conflict(400);
      return records.native(scope, data);
    }
    if (data.operation !== "command") throw conflict(400);
    if (!validKey(data.clientId)) throw conflict(400);
    if (action === "bundle") return bundle(data);
    const clients = watches.get(id);
    const shared = queue.get(id)?.sharedReview && data.sync === true;
    const other =
      (clients && !clients.has(data.clientId) && !shared) ||
      (queue.get(id)?.sharedReview && !shared);
    if (action === "detach") {
      disconnect(id, data.clientId);
      return {};
    }
    if (action === "status") {
      if (data.auto !== undefined && typeof data.auto !== "boolean")
        throw conflict(400);
      const state = view(id);
      if (other && state.run?.active)
        return { ...state, run: null, gate: null, snapshot: null };
      if (data.connected === true && (state.run?.active || state.runId)) {
        if (other && !state.run?.active && data.auto) disconnect(id);
        heartbeat(id, data.clientId, data.auto === true && !!state.runId);
        if (
          data.expectedRevision === state.revision &&
          data.runId === state.runId
        )
          waits.get(id)?.();
      }
      return project(data, state);
    }
    if (action === "inspect") {
      const record = await queue.inspect(id);
      const state = view(id);
      if (other) {
        state.run = null;
        state.gate = null;
        state.snapshot = null;
      }
      return { record, ...state };
    }
    if (!validKey(commandId)) throw conflict(400);
    const prior = storage.receipt(commandId, Date.now() - ttl);
    if (prior && prior.created < Date.now() - ttl) throw conflict(410);
    if (action === "receipt") {
      if (!prior || prior.digest !== data.digest) throw conflict(409);
      return prior.result ? JSON.parse(String(prior.result)) : { error: 423 };
    }
    const digest = fingerprint(data);
    if (prior) {
      if (prior.digest !== digest) throw conflict(422);
      if (!prior.result) throw conflict(423);
      return JSON.parse(String(prior.result));
    }
    if (
      !Number.isSafeInteger(data.created) ||
      data.created > Date.now() + 60000
    )
      throw conflict(400);
    if (data.created < Date.now() - ttl) throw conflict(410);
    if (busy.has(id)) throw conflict(409);
    db.prepare("DELETE FROM commands WHERE created<?").run(Date.now() - ttl);
    db.prepare("INSERT INTO commands VALUES(?,?,?,NULL)").run(
      commandId,
      digest,
      data.created,
    );
    busy.add(id);
    try {
      let result;
      try {
        if (other && queue.get(id)?.active) throw conflict(423);
        if (queue.get(id)?.active && queue.get(id).sharedReview && !shared)
          throw conflict(409);
        if (action === "approve" && (!shared || !queue.get(id)?.active))
          throw conflict(409);
        if (other || (!queue.get(id)?.active && action === "start"))
          disconnect(id);
        heartbeat(id, data.clientId);
        result = await mutate(id, data);
      } catch (error) {
        if (!error?.status) throw error;
        result = { error: error.status };
      }
      db.prepare("UPDATE commands SET result=? WHERE id=?").run(
        JSON.stringify(result),
        commandId,
      );
      return result;
    } finally {
      busy.delete(id);
    }
  }
  return {
    execute,
    history: storage.history,
    read: store.read,
    close() {
      closed = true;
      for (const id of watches.keys()) disconnect(id);
      queue.dispose();
      storage.close();
    },
  };
}
