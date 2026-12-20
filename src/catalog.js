import { resolvePreset } from "./library.js";
import { turnCount } from "./presets.js";

export const normalize = (value) => value.normalize("NFC").toLowerCase().trim();

// Immutable edits replace only changed rows, sources and parent lists.
// A combo inherits the cache identity of each connected list.
export function createCatalog() {
  const cache = new WeakMap();
  return (doc) => {
    const library = new Map(doc.library.map((x) => [x.id, x]));
    const list = new Map(doc.list.map((x) => [x.id, x]));
    const entries = new Map();
    for (const preset of [...doc.list, ...doc.combos]) {
      const dependencies = preset.parts
        ? preset.parts.map((id) => entries.get(id))
        : preset.rows.map((row) => library.get(row.ref));
      let entry = cache.get(preset);
      if (
        !entry ||
        entry.dependencies.length !== dependencies.length ||
        dependencies.some((dep, i) => dep !== entry.dependencies[i])
      ) {
        const titles = preset.parts
          ? []
          : dependencies
              .filter(Boolean)
              .map((source) => normalize(source.title));
        let count = "—",
          first,
          hasReview;
        try {
          const plan = resolvePreset(preset, library, list);
          count = turnCount(plan);
          const row = plan.rows[0];
          first = row.task.title;
          hasReview = plan.rows.some((r) => !!r.reviews);
        } catch {}
        entry = {
          preset,
          dependencies,
          count,
          first,
          hasReview,
          name: normalize(preset.name),
          titles,
        };
        cache.set(preset, entry);
      }
      entries.set(preset.id, entry);
    }
    return { entries, library, list };
  };
}

export function search(entries, query) {
  const key = normalize(query);
  if (!key) return [...entries.keys()];
  const found = new Set();
  for (const [id, entry] of entries) {
    if (
      entry.name.includes(key) ||
      entry.titles.some((t) => t.includes(key)) ||
      entry.preset.parts?.some((part) => found.has(part))
    )
      found.add(id);
  }
  return [...found];
}
