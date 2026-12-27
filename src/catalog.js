import { createPresetResolver, resolvePreset } from "./library.js";
import { currentLanguage } from "./i18n.js";
import { describePlan, turnCount } from "./presets.js";

export const normalize = (value) => value.normalize("NFC").toLowerCase().trim();

// Only shorten the focused step when the ellipsis saves space.
export function stepExcerpt(body) {
  const start = 48, end = 28;
  if (body.length <= start + end + 1) return [body];
  const head = body.slice(0, start).replace(/\p{Cs}$/u, "");
  const tail = body.slice(-end).replace(/^\p{Cs}/u, "");
  return [head, "…" + tail];
}

// Immutable edits replace only changed rows, sources and parent lists.
// A combo inherits the cache identity of each connected list.
export function createCatalog() {
  const cache = new WeakMap();
  return (doc) => {
    const library = new Map(doc.library.map((x) => [x.id, x]));
    const list = new Map(doc.list.map((x) => [x.id, x]));
    const entries = new Map();
    const resolve = createPresetResolver(library, list);
    for (const preset of [...doc.list, ...doc.combos]) {
      const dependencies = preset.parts
        ? preset.parts.map((id) =>
            typeof id === "string" ? entries.get(id) : library.get(id.ref),
          )
        : preset.rows.map((row) => library.get(row.ref));
      let entry = cache.get(preset);
      if (
        !entry ||
        entry.dependencies.length !== dependencies.length ||
        dependencies.some((dep, i) => dep !== entry.dependencies[i])
      ) {
        const titles = preset.parts
          ? dependencies
              .filter((dep) => dep?.title)
              .map((source) => normalize(source.title))
          : dependencies
              .filter(Boolean)
              .map((source) => normalize(source.title));
        /** @type {number|string} */
        let count = "—";
        let first, hasReview, needsInputs;
        try {
          const plan = resolve(preset);
          count = turnCount(plan);
          const row = plan.rows[0];
          first = row.task.title;
          needsInputs = plan.rows.some((row) => row.inputs);
          const last = plan.rows.at(-1);
          hasReview = plan.rows.some(
            (r) =>
              r.reviews &&
              (r !== last ||
                Object.keys(r.reviews).some(
                  (iteration) => Number(iteration) < r.repeat,
                )),
          );
        } catch {}
        entry = {
          preset,
          dependencies,
          count,
          first,
          hasReview,
          needsInputs,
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

// Per editor, retain only the most recent immutable plan. A catalog entry
// changes identity when the preset or any of its linked sources changes.
export function createPlanSelector() {
  let last;
  return (entry, library, list, session, reviews, preview) => {
    if (preview && entry.needsInputs)
      return describePlan(
        { name: entry.preset.name, items: preview },
        { session, reviews },
      );
    const language = currentLanguage();
    if (
      last &&
      last.entry === entry &&
      last.session === session &&
      last.language === language &&
      last.reviews === reviews &&
      last.preview === preview
    )
      return last.plan;
    const input = preview
      ? { name: entry.preset.name, items: preview }
      : resolvePreset(entry.preset, library, list);
    const sizes = new Map();
    // Across edits reuse only exact text byte lengths, never turn metadata.
    if (
      last &&
      !preview &&
      !last.preview &&
      last.entry.preset.id === entry.preset.id
    ) {
      for (const { text } of input.rows) {
        const bytes = last.sizes.get(text);
        if (bytes !== undefined) sizes.set(text, bytes);
      }
    }
    const plan = describePlan(input, { session, reviews, sizes });
    last = { entry, session, language, reviews, preview, plan, sizes };
    return plan;
  };
}

export function groupMatches(entries, query, prefs) {
  const matches = new Set(search(entries, query));
  const pinned = (prefs?.pinned ?? []).filter((x) => matches.delete(x));
  const recent = (prefs?.recent ?? []).filter((x) => matches.delete(x));
  return {
    pinned,
    recent,
    rest: [...matches],
    ids: [...pinned, ...recent, ...matches],
  };
}
