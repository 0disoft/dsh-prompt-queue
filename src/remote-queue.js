import { t } from "./i18n.js";

export async function checkCapabilities(doc, read) {
  const bundle = doc.action === "bundle";
  const { background, sharedReview } = doc.payload ?? {};
  if (!bundle && !(doc.action === "start" && (background || sharedReview)))
    return;
  const host = await read().catch(() => null);
  if (
    host?.protocol !== 2 ||
    host.authority !== "host" ||
    (bundle && host.reservations !== true) ||
    (background && host.background !== true) ||
    (sharedReview && host.sharedReview !== true)
  )
    throw Object.assign(
      Error(t("호스트와 화면의 Prompt Queue 버전을 맞추고 새로고침하세요.")),
      { rejected: true },
    );
}

// A manual pause has no gate ID. Polling may already have advanced the
// transport revision past another client's edit or resume.
export function matchesDraft(run, draft) {
  return !!(
    run?.active &&
    run.runId === draft.runId &&
    run.reason &&
    !run.cancelling &&
    run.gate?.gateId === draft.gate?.gateId &&
    (draft.key === undefined ||
      run.pending.some(
        (row) => row.key === draft.key && row.text === draft.original,
      ))
  );
}

export function remoteQueue(request, submissions) {
  const sessions = new Map();
  const clientId = crypto.randomUUID();
  function disconnect(id) {
    request({
      operation: "command",
      action: "detach",
      session: id,
      clientId,
    }).catch(() => {});
  }
  function leave() {
    for (const [id, local] of sessions) if (local.watchers) disconnect(id);
  }
  window.addEventListener("pagehide", leave);
  function state(id) {
    if (!sessions.has(id))
      sessions.set(id, {
        listeners: new Set(),
        sequence: 0,
        watchers: 0,
        busy: false,
      });
    return sessions.get(id);
  }
  function notify(local, run) {
    local.run = run;
    for (const fn of local.listeners) fn();
  }
  function warn(local, error) {
    if (local.run) notify(local, { ...local.run, notice: error.message });
  }
  async function refresh(id, action = "status", auto = false) {
    const local = state(id);
    const ticket = ++local.sequence;
    const result = await request({
      operation: "command",
      action,
      session: id,
      clientId,
      connected: local.watchers > 0,
      auto: auto && !submissions.pending(id),
      sync: true,
      since: local.revision,
      snapshot: local.snapshot,
      expectedRevision: local.revision,
      runId: local.runId,
    });
    if (sessions.get(id) !== local) return null;
    if (local.sequence !== ticket) return result.record;
    if (result.delta) {
      const { from, base, patch } = result.delta;
      if (
        !local.projection ||
        from !== local.revision ||
        base !== local.snapshot ||
        result.runId !== local.runId ||
        ![from, from + 1].includes(result.revision)
      ) {
        local.snapshot = undefined;
        return refresh(id, "inspect");
      }
      // Local warnings are not part of the host snapshot used to compute a delta.
      result.run = { ...local.projection, ...patch };
    }
    local.snapshot = result.snapshot;
    local.revision = result.revision;
    local.runId = result.runId;
    if (result.run !== undefined) {
      local.projection = result.run;
      notify(
        local,
        result.run
          ? { ...result.run, runId: result.runId, gate: result.gate }
          : null,
      );
    } else if (local.run && local.run.gate?.gateId !== result.gate?.gateId) {
      notify(local, { ...local.run, gate: result.gate });
    }
    return result.record;
  }
  async function command(id, action, payload = null, record = null) {
    const local = state(id);
    if (local.busy)
      throw Error(
        t("다른 창에서 실행 기록을 변경했습니다. PQ를 다시 열어 주세요."),
      );
    local.busy = true;
    local.sequence++;
    let targetRunId;
    try {
      if (local.revision === undefined) await refresh(id);
      if (sessions.get(id) !== local) return false;
      targetRunId = record?.state?.runId ?? local.runId;
      const doc = {
        operation: "command",
        action,
        sync: true,
        session: id,
        clientId,
        commandId: crypto.randomUUID(),
        created: Date.now(),
        expectedRevision: record?.revision ?? local.revision,
        runId: targetRunId,
        payload,
      };
      if (action === "transfer")
        await submissions.send({ ...doc, count: local.run.pending.length });
      else {
        try {
          await request(doc);
        } catch (error) {
          if (error.rejected) throw error;
          // Reconcile a lost reply by its digest; never issue a second write.
          const bytes = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(JSON.stringify(doc)),
          );
          const digest = Array.from(new Uint8Array(bytes), (x) =>
            x.toString(16).padStart(2, "0"),
          ).join("");
          await request({
            operation: "command",
            action: "receipt",
            clientId,
            session: id,
            commandId: doc.commandId,
            digest,
          });
        }
      }
      // The host already acknowledged this write. Only retry the read.
      if (sessions.get(id) !== local) return true;
      try {
        await refresh(id);
      } catch {
        if (sessions.get(id) !== local) return true;
        local.snapshot = undefined;
        try {
          await refresh(id);
        } catch {
          if (local.runId !== targetRunId) return true;
          warn(
            local,
            Error(
              t(
                "요청은 접수됐지만 최신 상태를 불러오지 못했습니다. 다시 등록하지 마세요.",
              ),
            ),
          );
          local.schedule?.(400);
          return true;
        }
      }
      local.schedule?.();
      return true;
    } catch (error) {
      if (sessions.get(id) !== local) throw error;
      const previous = local.snapshot;
      const revision = local.revision;
      try {
        await refresh(id);
      } catch {}
      // A rejected queue edit can publish a size limit without changing the checkpoint.
      const queueEdit =
        action === "append" ||
        (action === "change" &&
          (payload?.action === "edit" || payload?.action === "insert"));
      const explained =
        error.rejected &&
        local.snapshot !== previous &&
        local.run?.notice &&
        ((queueEdit && local.revision === revision) ||
          action === "resume" ||
          (action === "approve" && payload?.gateId === local.run.gate?.gateId));
      // Refresh may have switched the panel to a different run.
      if (local.runId === targetRunId && !explained) warn(local, error);
      throw error;
    } finally {
      local.busy = false;
    }
  }
  function control(id, action, payload = null, baseline = undefined) {
    const local = state(id);
    const runId = local.runId;
    if (
      action === "stop" &&
      payload &&
      (local.control || payload.gateId !== local.run?.gate?.gateId)
    )
      return Promise.resolve(false);
    // A queued draft must still belong to the review shown at Apply time.
    const draft =
      action === "change" &&
      (payload?.action === "edit" || payload?.action === "insert");
    const gateId = local.run?.gate?.gateId;
    const send = () => {
      if (
        (draft && gateId !== local.run?.gate?.gateId) ||
        (baseline && !matchesDraft(local.run, baseline))
      )
        return Promise.resolve(false);
      return command(id, action, payload).catch(() => false);
    };
    // Keep run-level stops and pauses ordered with earlier queue edits.
    // Never defer a turn cancellation or an approval to another step.
    if (local.control && !["stop", "pause", "change"].includes(action))
      return Promise.resolve(false);
    const result = local.control
      ? local.control.then(() =>
          sessions.get(id) === local &&
          local.runId === runId &&
          local.run?.active
            ? send()
            : false,
        )
      : send();
    local.control = result;
    result.finally(() => {
      if (local.control === result) local.control = null;
    });
    return result;
  }
  return {
    bundle: (id, payload) =>
      request({
        operation: "command",
        action: "bundle",
        session: id,
        clientId,
        payload,
      }),
    get: (id) => state(id).run,
    subscribe(id, fn) {
      const local = state(id);
      local.listeners.add(fn);
      return () => local.listeners.delete(fn);
    },
    watchResume(id) {
      const local = state(id);
      let released = false;
      function release() {
        if (released) return;
        released = true;
        if (local.watchers && --local.watchers === 0) local.stop();
      }
      if (local.watchers++ > 0) return release;
      let stopped = false,
        timer;
      // A skipped or failed poll has not completed the reopen handshake.
      let first = true;
      let pollTicket;
      async function poll() {
        if (!local.busy && pollTicket === undefined) {
          const response = refresh(id, "status", first);
          pollTicket = local.sequence;
          try {
            await response;
            first = false;
          } catch (e) {
            if (!stopped && local.sequence === pollTicket) {
              // A local error replaces the host notice. Request a full view on reconnect.
              local.snapshot = undefined;
              warn(local, e);
            }
          } finally {
            pollTicket = undefined;
          }
        }
        schedule();
      }
      function schedule(delay = local.run?.active || local.runId ? 400 : 5000) {
        clearTimeout(timer);
        if (!stopped) timer = setTimeout(poll, delay);
      }
      local.schedule = schedule;
      local.stop = () => {
        if (!stopped) {
          stopped = true;
          // Retire only this poll, never a newer command or inspection.
          if (pollTicket === local.sequence) local.sequence++;
          clearTimeout(timer);
          local.watchers = 0;
          local.schedule = undefined;
          disconnect(id);
        }
      };
      poll();
      return release;
    },
    async inspect(id) {
      const local = state(id);
      const record = await refresh(id, "inspect");
      if (sessions.get(id) !== local || local.run?.active) return null;
      // A status poll can observe a newer checkpoint while inspection waits for DSH.
      if (record && record.revision < local.revision) {
        if (!local.runId) return null;
        throw Error(
          t("다른 창에서 실행 기록을 변경했습니다. PQ를 다시 열어 주세요."),
        );
      }
      return record;
    },
    start: (id, plan, autoResume, background = false, sharedReview = false) =>
      command(id, "start", { plan, autoResume, background, sharedReview }),
    approve: (id, gate) => control(id, "approve", gate),
    disableSharing: (id) => control(id, "disableSharing"),
    disableBackground: (id) => control(id, "disableBackground"),
    async admitRecovery(id, record, decision) {
      await command(id, "recover", { decision, result: record.result }, record);
      return { done: Promise.resolve() };
    },
    discard: (id, record) =>
      command(id, "discard", { result: record.result }, record),
    transfer: (id) => command(id, "transfer"),
    append: (id, plan) => control(id, "append", { plan }),
    pause: (id) => control(id, "pause"),
    resume: (id) => control(id, "resume"),
    stop: (id, gate) => control(id, "stop", gate),
    cancel: (id) => control(id, "cancel"),
    change: (id, key, action, value, baseline = undefined) =>
      control(id, "change", { key, action, value }, baseline),
    dispose() {
      window.removeEventListener("pagehide", leave);
      for (const local of sessions.values()) {
        // In-flight commands can still hold this session after the map is cleared.
        local.listeners.clear();
        local.stop?.();
      }
      sessions.clear();
    },
  };
}
