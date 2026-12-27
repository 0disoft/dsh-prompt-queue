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
      // The saved text may predate input mode. Compare its literal template
      // in the validated draft positions, preserving step and repeat expansion.
      const rows = plan.rows.map((row) =>
        target({ part: row.part ?? 1, row: row.rowNumber })
          ? { ...row, text: saved.text, inputs: false }
          : row,
      );
      before = describePlan({ ...plan, rows }, options).items;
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

function outline(preset, catalog, session) {
  if (!preset) return [];
  const { library, list } = catalog;
  try {
    return describePlan(resolvePreset(preset, library, list), {
      session,
    }).items.map((item) => {
      const { part, row } = item.origin;
      const parent = preset.parts
        ? partPreset(preset.parts[part - 1], library, list)
        : preset;
      const source = parent.rows[row - 1];
      return {
        text: item.text,
        ref: source.ref,
        inputs: !!source.inputs,
        group: item.group,
        review: item.reviewName,
      };
    });
  } catch {
    return null;
  }
}

// Compare rendered positions, not the number of references: a repeated part
// contributes every turn but the combination appears only once.
export function changeImpact(before, after, session) {
  const changes = [];
  for (const id of new Set([
    ...after.entries.keys(),
    ...before.entries.keys(),
  ])) {
    const old = before.entries.get(id),
      next = after.entries.get(id);
    if (old === next) continue;
    const a = outline(old?.preset, before, session),
      b = outline(next?.preset, after, session);
    const refs = new Set();
    let changed = 0;
    const reviews = (items) =>
      items?.flatMap((x, i) => (x.review ? [i + 1] : [])) ?? [];
    for (let i = 0; i < Math.max(a?.length ?? 0, b?.length ?? 0); i++) {
      const x = a?.[i],
        y = b?.[i];
      if (
        x?.text !== y?.text ||
        x?.inputs !== y?.inputs ||
        x?.group !== y?.group ||
        x?.ref !== y?.ref ||
        x?.review !== y?.review
      ) {
        if (x?.ref && after.library.has(x.ref)) refs.add(x.ref);
        if (y?.ref) refs.add(y.ref);
        changed++;
      }
    }
    if (!changed && a && b && old?.preset.name === next?.preset.name) continue;
    const preset = next?.preset ?? old.preset;
    changes.push({
      id,
      name: preset.name,
      combo: !!preset.parts,
      before: a?.length,
      after: b?.length,
      changed: a && b ? changed : null,
      refs: [...refs],
      reviews: [reviews(a), reviews(b)],
    });
  }
  return changes;
}
