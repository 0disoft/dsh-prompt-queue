import { t } from "./i18n.js";
import { HOLD, MAX_TURNS } from "./wire.js";
// No host, timer, storage or random ID access. Events are replayable and
// previous values remain safe to use as queued checkpoint writes.
export function initialState({
  name,
  runId,
  pending,
  record,
  decision,
  autoResume = false,
}) {
  const saved = record?.state;
  const state = {
    ...((saved ? saved.autoResume === true : autoResume) && {
      autoResume: true,
    }),
    waitingReview: saved?.waitingReview,
    name,
    runId,
    pending,
    total: saved?.total ?? pending.length,
    completed: saved?.completed ?? 0,
    skipped: saved?.skipped ?? 0,
    autoSkipped: saved?.autoSkipped ?? 0,
    prior: saved?.prior ?? null,
    reason: saved
      ? saved.reason === HOLD.review
        ? HOLD.review
        : HOLD.recovery
      : "",
    status: t("연결 중"),
    cancelling: false,
  };
  if (!saved?.current) return state;
  if (!["done", "skip"].includes(decision))
    throw Error(t("이전 요청을 확인하세요."));
  return finishTurn(
    { ...state, current: saved.current },
    decision === "skip",
    decision === "done" &&
      record.result === "completed" &&
      saved.reason !== HOLD.external &&
      record.none,
  );
}

// Both manual decisions consume the uncertain request without resubmitting it.
// Only a verified completion may omit further conditional repeats.
export function recoveryPreview(record) {
  if (!["ready", "completed", "unknown"].includes(record.result)) return [];
  const { name, runId, pending } = record.state;
  const decisions = record.result === "unknown" ? ["done", "skip"] : ["done"];
  return decisions.map((decision) => ({
    decision,
    state: initialState({
      name,
      runId,
      pending: [...pending],
      record,
      decision,
    }),
  }));
}

function release(state) {
  return {
    ...state,
    current: undefined,
    requestId: undefined,
    after: undefined,
    phase: undefined,
  };
}

function finishTurn(state, skip, none) {
  const { current, pending, prior } = state;
  // The inbox can empty before completion without leaving a splice event.
  const group = none && state.reason !== HOLD.external ? current.group : null;
  const stop = group && prior === group;
  let omitted = 0;
  if (stop) {
    while (
      omitted < pending.length &&
      pending[omitted].group === group &&
      !pending[omitted].review
    )
      omitted++;
  }
  const remaining = pending.slice(omitted);
  // A normal completion still needs approval if the pending cancellation fails.
  const review = current.review && remaining.length;
  return {
    ...release(state),
    anchor:
      !skip && state.requestId && Number.isSafeInteger(state.after)
        ? {
            requestId: state.requestId,
            after: state.after,
            conditional: !!current.group,
          }
        : undefined,
    pending: remaining,
    completed: state.completed + Number(!skip),
    skipped: state.skipped + Number(skip) + omitted,
    autoSkipped: state.autoSkipped + omitted,
    waitingReview: review ? current.reviewName : undefined,
    prior: stop ? null : group || null,
    reason: review ? HOLD.review : state.reason,
    cause: review ? undefined : state.cause,
  };
}

// A prepared submission may still be returned to the front before the RPC.
export function freeTurns(state) {
  return (
    MAX_TURNS -
    state.pending.length -
    Number(!!state.current && state.phase === "prepared")
  );
}

function edit(state, { action, key, value, nextKey }) {
  if (state.cancelling) return state;
  const index = state.pending.findIndex((x) => x.key === key);
  if (action !== "insert" && index < 0) return state;
  const pending = state.pending.slice();
  const row = pending[index];
  switch (action) {
    case "insert":
    case "edit":
      if (typeof value !== "string" || !value.trim()) return state;
      if (action === "insert") {
        if (freeTurns(state) <= 0) return state;
        pending.unshift({ key: nextKey, text: value, review: false });
        return { ...state, pending, total: state.total + 1 };
      }
      pending[index] = {
        ...row,
        group: undefined,
        text: value,
        ...(row.group ? { detached: true } : {}),
      };
      break;
    case "batchUp":
    case "batchDown": {
      if (!row.batch) return state;
      // Move a contiguous block without regrouping turns manually interleaved by the user.
      let first = index,
        last = index + 1;
      while (first > 0 && pending[first - 1].batch === row.batch) first--;
      while (last < pending.length && pending[last].batch === row.batch) last++;
      const up = action === "batchUp";
      const other = pending[up ? first - 1 : last];
      if (!other?.batch) return state;
      let dest = up ? first - 1 : last;
      if (up)
        while (dest > 0 && pending[dest - 1].batch === other.batch) dest--;
      else
        while (dest < pending.length && pending[dest].batch === other.batch)
          dest++;
      const block = pending.splice(first, last - first);
      pending.splice(up ? dest : dest - block.length, 0, ...block);
      break;
    }
    case "removeBatch": {
      if (!row.batch) return state;
      const rest = pending.filter((x) => x.batch !== row.batch);
      return {
        ...state,
        pending: rest,
        skipped: state.skipped + pending.length - rest.length,
      };
    }
    case "skip":
      pending.splice(index, 1);
      return { ...state, pending, skipped: state.skipped + 1 };
    case "review":
      // Older clients send a toggle without an explicit checkbox value.
      pending[index] = {
        ...row,
        review: typeof value === "boolean" ? value : !row.review,
      };
      break;
    case "up":
    case "down": {
      const target = index + (action === "up" ? -1 : 1);
      if (!pending[target]) return state;
      pending.splice(index, 1);
      pending.splice(target, 0, row);
      break;
    }
    default:
      return state;
  }
  return { ...state, pending };
}

/** @param {{reason?: string, cancelling?: boolean, current?: unknown}} state */
export function canResume({ reason, cancelling, current }) {
  return !!reason && !cancelling && (!current || reason === HOLD.manual);
}

export function transition(state, event) {
  if (state.terminal) return state;
  switch (event.type) {
    case "append": {
      if (
        state.cancelling ||
        !event.items.length ||
        event.items.length > freeTurns(state)
      )
        return state;
      return {
        ...state,
        pending: [...state.pending, ...event.items],
        total: state.total + event.items.length,
      };
    }
    case "change":
      return edit(state, event);
    case "hold":
      if (
        state.cancelling ||
        (state.reason &&
          event.reason !== HOLD.external &&
          !(event.reason === HOLD.manual &&
            state.reason === HOLD.external &&
            state.cause === "busy")) ||
        state.reason === event.reason
      )
        return state;
      return { ...state, reason: event.reason, cause: event.cause };
    case "wait":
      return { ...state, status: t("다음 전송 보류") };
    case "resume":
      if (!canResume(state)) return state;
      return {
        ...state,
        waitingReview: undefined,
        reason: "",
        cause: undefined,
      };
    case "reserve":
      if (state.reason || state.current || !state.pending.length)
        throw Error(t("전송할 수 없는 상태입니다."));
      return {
        ...state,
        current: state.pending[0],
        pending: state.pending.slice(1),
        status: t("전송 중"),
      };
    case "prepare":
      if (!state.current || state.requestId)
        throw Error(t("요청 준비 상태가 아닙니다."));
      return {
        ...state,
        requestId: event.requestId,
        after: event.after,
        phase: "prepared",
      };
    case "accepted":
      return {
        ...state,
        status: event.status,
        phase: state.phase === "prepared" ? "accepted" : state.phase,
      };
    case "running":
      return state.phase === "running" ? state : { ...state, phase: "running" };
    case "return":
      return { ...release(state), pending: [state.current, ...state.pending] };
    case "completed":
      return finishTurn(state, false, event.none);
    case "cancel":
      return { ...state, cancelling: true, reason: HOLD.cancelling };
    case "cancelFailed":
      return {
        ...state,
        cancelling: false,
        reason: state.reason === HOLD.review ? HOLD.review : HOLD.manual,
      };
    case "end":
      return {
        ...state,
        terminal: true,
        status: event.status,
        pending: [],
        current: undefined,
      };
    default:
      throw Error("Unknown queue event");
  }
}

export function checkpoint(s) {
  const {
    prior,
    runId,
    name,
    total,
    completed,
    skipped,
    autoSkipped,
    reason,
    pending,
    current,
    requestId,
    after,
  } = s;
  return {
    version: 1,
    ...(s.autoResume && { autoResume: true }),
    ...(s.autoResume &&
      !current &&
      !reason &&
      s.anchor && { anchor: s.anchor }),
    waitingReview: s.waitingReview,
    prior,
    phase: current ? s.phase : reason ? "paused" : "ready",
    runId,
    name,
    total,
    completed,
    skipped,
    autoSkipped,
    reason,
    ...(s.cause ? { cause: s.cause } : {}),
    pending,
    current,
    requestId,
    after,
  };
}
