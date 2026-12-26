import { t } from "./i18n.js";
import { MAX_TURNS } from "./wire.js";
// The persisted document stays compatible with v0.6. Only the wire protocol
// uses patches, and only against the last acknowledged session revision.
export function dictionary(state) {
  const texts = new Map();
  function compact(item) {
    if (!texts.has(item.text)) texts.set(item.text, texts.size);
    return { ...item, text: texts.get(item.text) };
  }
  const pending = state.pending.map(compact);
  const current = state.current ? compact(state.current) : state.current;
  return { ...state, pending, current, bodies: [...texts.keys()] };
}

export function restoreDictionary(doc) {
  if (!doc?.bodies) return doc;
  const { bodies, ...state } = doc;
  if (
    !Array.isArray(bodies) ||
    !Array.isArray(state.pending) ||
    state.pending.length > MAX_TURNS
  )
    throw Error("Invalid prompt dictionary");
  function restore(item) {
    if (!Number.isInteger(item.text) || typeof bodies[item.text] !== "string")
      throw Error("Invalid prompt reference");
    return { ...item, text: bodies[item.text] };
  }
  state.pending = state.pending.map(restore);
  if (state.current) state.current = restore(state.current);
  return state;
}

const scalar = [
  "waitingReview",
  "phase",
  "autoResume",
  "anchor",
  "total",
  "completed",
  "skipped",
  "autoSkipped",
  "prior",
  "reason",
  "cause",
  "requestId",
  "after",
];
function byKey(state) {
  const map = new Map(state.pending.map((x) => [x.key, x]));
  if (state.current) map.set(state.current.key, state.current);
  return map;
}

export function delta(base, next) {
  if (base.runId !== next.runId || base.name !== next.name)
    throw Error(t("실행 정보가 변경되었습니다."));
  const patch = { runId: next.runId, current: next.current?.key ?? null };
  for (const field of scalar) {
    if (next[field] !== base[field]) patch[field] = next[field] ?? null;
  }
  if (
    base.pending.length !== next.pending.length ||
    base.pending.some((x, i) => next.pending[i].key !== x.key)
  ) {
    patch.order = next.pending.map((x) => x.key);
  }
  const previous = byKey(base);
  for (const [key, item] of byKey(next)) {
    if (previous.get(key) !== item) (patch.items ??= []).push(item);
  }
  return patch;
}

export function applyDelta(base, patch) {
  if (!base || base.runId !== patch?.runId || !Object.hasOwn(patch, "current"))
    throw Error("Invalid run");
  const items = byKey(base);
  if (patch.items !== undefined) {
    if (!Array.isArray(patch.items) || patch.items.length > MAX_TURNS)
      throw Error("Invalid edits");
    for (const item of patch.items) items.set(item.key, item);
  }
  const order = patch.order ?? base.pending.map((x) => x.key);
  if (!Array.isArray(order) || order.length > MAX_TURNS)
    throw Error("Invalid order");
  function lookup(key) {
    const item = items.get(key);
    if (!item) throw Error("Unknown step");
    return item;
  }
  const state = {
    ...base,
    pending: order.map(lookup),
    current: patch.current === null ? undefined : lookup(patch.current),
  };
  for (const field of scalar) {
    if (Object.hasOwn(patch, field))
      state[field] =
        patch[field] === null && field !== "prior" ? undefined : patch[field];
  }
  return state;
}
