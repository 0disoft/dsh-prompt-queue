import { resolvePreset, partPreset } from "./library.js";
import { describePlan } from "./presets.js";

// Count each linked preset once. Repeated parts are expanded only on demand.
export function sourceUsage(lists, combos, sourceId) {
  const links = new Map();
  const entries = [];
  function add(preset, active) {
    entries.push({ preset, active });
  }
  for (const preset of lists) {
    const rows = preset.rows.filter((row) => row.ref === sourceId);
    if (!rows.length) continue;
    const active = rows.some((row) => row.enabled !== false);
    links.set(preset.id, active);
    add(preset, active);
  }
  const direct = entries.filter((x) => x.active).length;
  for (const preset of combos) {
    if (preset.parts.some((id) => id.ref === sourceId || links.has(id)))
      add(
        preset,
        preset.parts.some((id) => id.ref === sourceId || links.get(id)),
      );
  }
  return {
    entries,
    direct,
    combined: entries.filter((x) => x.active).length - direct,
  };
}

// Freeze the draft structure for both renders. Reordering, review edits and
// changes to other sources must not be attributed to this source.
export function compareTurns(preset, library, list, source, saved, session) {
  const plan = resolvePreset(preset, library, list);
  const options = { session };
  const items = describePlan(plan, options).items;
  const target = ({ part, row }) => {
    const child = preset.parts
      ? partPreset(preset.parts[part - 1], library, list)
      : preset;
    return child.rows[row - 1].ref === source.id;
  };
  let before;
  if (saved) {
    if (saved.text === source.text) before = items;
    else {
      const previous = new Map(library);
      previous.set(source.id, { ...source, text: saved.text });
      before = describePlan(
        resolvePreset(preset, previous, list),
        options,
      ).items;
    }
  }
  const positions = [];
  let count = 0,
    conditional = false,
    maySkip = false;
  for (const [i, item] of items.entries()) {
    const { origin, group, reviewName } = item;
    if (target(origin) && item.text !== before?.[i].text) {
      count++;
      conditional ||= maySkip || !!group;
      const { part, row } = origin;
      let span = positions.at(-1);
      if (!span || span.part !== part || span.row !== row || span.end !== i) {
        span = { part, row, start: i + 1, end: i + 1, reviews: [] };
        positions.push(span);
      }
      span.end = i + 1;
      if (reviewName) span.reviews.push({ turn: i + 1, name: reviewName });
    }
    maySkip ||= !!group;
  }
  return { count, conditional, positions };
}

export function independentRow(row, text) {
  const { ref, ...rest } = row;
  return { ...rest, text };
}

export function detachDraft(doc, preset, index, source, saved) {
  const rows = preset.rows.with(
    index,
    independentRow(preset.rows[index], source.text),
  );
  return {
    ...doc,
    list: doc.list.map((p) => (p === preset ? { ...p, rows } : p)),
    library:
      saved && saved.text !== source.text
        ? doc.library.map((s) =>
            s.id === source.id ? { ...s, text: saved.text } : s,
          )
        : doc.library,
  };
}
