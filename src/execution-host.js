import { setImmediate as settle } from "node:timers/promises";
import { createQueue } from "./runner.js";
import { hostSessions } from "./host-sessions.js";
import {
  openExecution,
  hostStore,
  fingerprint,
  conflict,
} from "./host-store.js";
import { MAX_TURNS } from "./wire.js";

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
  const storage = openExecution(dir);
  const { db, records } = storage;
  const transfers = new Map(),
    waits = new Map(),
    watches = new Map(),
    busy = new Set();
  const store = hostStore(records, scope, transfers, db);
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
  const queue = createQueue(hostSessions(scope, beforeNext), store);
  function disconnect(id) {
    const watcher = watches.get(id);
    if (!watcher) return;
    clearTimeout(watcher.timer);
    watcher.close?.();
    watches.delete(id);
    // A screen lease and a live host run have different lifetimes.
    if (!queue.get(id)?.background) queue.detach(id);
  }
  function heartbeat(id, clientId, auto = false) {
    const watcher = watches.get(id) ?? { clientId };
    if (watcher.clientId !== clientId) return;
    clearTimeout(watcher.timer);
    watcher.timer = setTimeout(() => disconnect(id), 15000);
    watcher.timer.unref();
    watches.set(id, watcher);
    if (auto && !watcher.close && !queue.get(id)?.active) {
      queue.forget(id);
      watcher.close = queue.watchResume(id);
    }
  }
  const snapshots = new WeakMap();
  const cursor = db.prepare(
    "SELECT revision,json_extract(body,'$.runId') AS runId FROM runs WHERE session=?",
  );
  function view(id) {
    const row = cursor.get(id);
    const run = queue.get(id) ?? null;
    if (run && !snapshots.has(run)) snapshots.set(run, crypto.randomUUID());
    return {
      revision: row?.revision ?? 0,
      runId: row?.runId ?? null,
      run,
      snapshot: run ? snapshots.get(run) : null,
    };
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
          typeof payload.background !== "boolean")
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
        case "disableBackground":
          if (!queue.get(id).background) throw conflict(409);
          queue.disableBackground(id);
          break;
        case "pause":
          queue.pause(id);
          break;
        case "resume":
          queue.resume(id);
          break;
        case "stop":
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
    const watcher = watches.get(id);
    const other = watcher && watcher.clientId !== data.clientId;
    if (action === "detach") {
      if (!other) disconnect(id);
      return {};
    }
    if (action === "status") {
      const state = view(id);
      if (other && state.run?.active) return { ...state, run: null };
      if (data.connected === true && (state.run?.active || state.runId)) {
        if (other && !state.run?.active && data.auto) disconnect(id);
        heartbeat(id, data.clientId, !!data.auto && !!state.runId);
        if (
          data.expectedRevision === state.revision &&
          data.runId === state.runId
        )
          waits.get(id)?.();
      }
      if (state.snapshot && state.snapshot === data.snapshot) delete state.run;
      return state;
    }
    if (action === "inspect") {
      const record = await queue.inspect(id);
      const state = view(id);
      if (other) {
        state.run = null;
        state.snapshot = null;
      }
      return { record, ...state };
    }
    if (!validKey(commandId)) throw conflict(400);
    const prior = db
      .prepare("SELECT * FROM commands WHERE id=?")
      .get(commandId);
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
      data.created < Date.now() - ttl ||
      data.created > Date.now() + 60000
    )
      throw conflict(400);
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
        if (other) disconnect(id);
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
