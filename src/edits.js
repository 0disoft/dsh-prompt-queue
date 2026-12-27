// Documents are immutable. Keep references, budgeting their serialized UTF-8
// size conservatively even when two snapshots share most of their objects.
export const editLimit = 20;
export const editBytes = 8 * 1024 * 1024;

function selection(
  doc,
  {
    id = undefined,
    rowId = undefined,
    sourceId = undefined,
    rowIndex = undefined,
  },
) {
  const preset =
    doc.list.find((p) => p.id === id) ??
    doc.combos.find((p) => p.id === id) ??
    doc.list[0] ??
    doc.combos[0];
  const rows = preset && preset.id === id ? preset.rows : undefined;
  const index = rows?.findIndex((row) => row.rowId === rowId) ?? -1;
  const selected =
    index >= 0
      ? index
      : rowId && rows && rowIndex != null
        ? Math.min(rowIndex, rows.length - 1)
        : -1;
  return {
    doc,
    id: preset?.id,
    rowId: rows?.[selected]?.rowId ?? null,
    rowIndex: selected,
    sourceId:
      sourceId && doc.library.some((s) => s.id === sourceId) ? sourceId : null,
  };
}

export function beginEdits(base, doc = base, target = {}) {
  return {
    base,
    current: selection(doc, target),
    past: [],
    future: [],
    group: null,
  };
}

// Settings can remount and edit the shared draft while the previous save is in flight.
export async function saveEdits(save, doc, draft, target) {
  const submitted = draft?.current;
  const saved = await save(doc);
  if (draft?.current !== submitted) return null;
  return beginEdits(saved, saved, target);
}

export function navigate(state, target) {
  return {
    ...state,
    current: selection(state.current.doc, { ...state.current, ...target }),
    group: null,
  };
}

function snapshot(current) {
  return {
    current,
    bytes: new TextEncoder().encode(JSON.stringify(current)).byteLength,
  };
}

// Newest entries are first. Drop the furthest entries, never skip an edit
// in the middle of an undo or redo chain.
function fit(entries, budget) {
  let end = 0;
  while (
    end < entries.length &&
    end < editLimit &&
    entries[end].bytes <= budget
  ) {
    budget -= entries[end++].bytes;
  }
  return { entries: entries.slice(0, end), budget };
}

export function editDocument(state, doc, target = {}, group = null) {
  const previous = state.current;
  const current = selection(doc, { ...previous, ...target });
  if (group !== null && group === state.group) return { ...state, current };
  const past = fit([snapshot(previous), ...state.past], editBytes).entries;
  return { base: state.base, current, group, past, future: [] };
}

export function travel(state, direction) {
  const from = direction === "undo" ? "past" : "future";
  const to = from === "past" ? "future" : "past";
  if (!state[from].length) return state;
  const [next, ...rest] = state[from];
  const reverse = fit([snapshot(state.current), ...state[to]], editBytes);
  return {
    ...state,
    current: next.current,
    group: null,
    [from]: fit(rest, reverse.budget).entries,
    [to]: reverse.entries,
  };
}
