import { starterPacks } from "./starter.js";
import { equal } from "./merge.js";

// IDs like "minor" also exist in private profiles. A matching ID alone
// is never evidence of an example, nor is matching text in a copied item.
const kinds = ["library", "list", "combos"];
let templates;
function matches(item, kind) {
  const prefix = item.id.match(/^example:[0-9a-f-]{36}:/)?.[0] ?? "";
  const key = item.id.slice(prefix.length);
  const suffix = item.exampleSuffix ?? "";
  if (suffix && (!prefix || !/^ \(\d+\)$/.test(suffix))) return false;
  const field = kind === "library" ? "title" : "name";
  return templates[kind].get(key)?.some((base) => {
    const expected = { ...base, id: item.id, [field]: base[field] + suffix };
    if (suffix) expected.exampleSuffix = suffix;
    if (prefix && base.rows)
      expected.rows = base.rows.map((r) => ({ ...r, ref: prefix + r.ref }));
    if (prefix && base.parts)
      expected.parts = base.parts.map((id) => prefix + id);
    return equal(item, expected);
  });
}

export function exampleRemoval(doc) {
  if (!templates) {
    const packs = starterPacks();
    templates = Object.fromEntries(
      kinds.map((kind) => {
        const map = new Map();
        for (const pack of packs)
          for (const p of pack[kind]) {
            if (!map.has(p.id)) map.set(p.id, []);
            map.get(p.id).push(p);
          }
        return [kind, map];
      }),
    );
  }
  const candidates = (kind) =>
    new Set(doc[kind].filter((p) => matches(p, kind)).map((p) => p.id));
  const library = candidates("library"),
    list = candidates("list"),
    combos = candidates("combos");
  // Protect edited descendants first, then keep the complete dependency
  // closure of every surviving combination and list (even disabled rows).
  for (const p of doc.list)
    if (p.rows.some((row) => !library.has(row.ref))) list.delete(p.id);
  for (const p of doc.combos)
    if (p.parts.some((id) => !list.has(id))) combos.delete(p.id);
  for (const p of doc.combos)
    if (!combos.has(p.id))
      for (const part of p.parts) {
        if (typeof part === "string") list.delete(part);
        else library.delete(part.ref);
      }
  for (const p of doc.list)
    if (!list.has(p.id)) for (const row of p.rows) library.delete(row.ref);
  const targets = { library, list, combos };
  const next = { ...doc },
    removed = {};
  for (const kind of kinds) {
    next[kind] = doc[kind].filter((p) => !targets[kind].has(p.id));
    removed[kind] = doc[kind].filter((p) => targets[kind].has(p.id));
  }
  return { next, removed };
}

export function listRemoval(doc, id) {
  const affected = [];
  const combos = [];
  for (const combo of doc.combos) {
    if (!combo.parts.includes(id)) {
      combos.push(combo);
      continue;
    }
    const keep = (_, i) => combo.parts[i] !== id;
    const parts = combo.parts.filter(keep);
    const partIds = combo.partIds.filter(keep);
    const gates = combo.gates?.filter((g) => partIds.includes(g.partId));
    affected.push({
      combo,
      remaining: parts.length,
      removed: combo.parts.length - parts.length,
      reviews: (combo.gates?.length ?? 0) - (gates?.length ?? 0),
    });
    if (parts.length)
      combos.push({ ...combo, parts, partIds, ...(gates ? { gates } : {}) });
  }
  const list = doc.list.filter((p) => p.id !== id);
  return {
    affected,
    unlink: { ...doc, list, combos },
    cascade: {
      ...doc,
      list,
      combos: doc.combos.filter((p) => !p.parts.includes(id)),
    },
  };
}
