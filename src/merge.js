import { validate } from "./library.js";
import { encode, prepareImport } from "./transfer.js";

// Rows have positional identity only. Resolve the whole containing list when
// both editors changed it, instead of guessing which repeated row was moved.
const kinds = ["library", "list", "combos"];
function equal(a, b) {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  );
}
export function compare(base, draft, latest) {
  const changes = [];
  for (const kind of kinds) {
    const [before, local, remote] = [base, draft, latest].map(
      (doc) => new Map(doc[kind].map((x) => [x.id, x])),
    );
    for (const id of new Set([
      ...remote.keys(),
      ...local.keys(),
      ...before.keys(),
    ])) {
      const original = before.get(id),
        mine = local.get(id),
        theirs = remote.get(id);
      if (equal(mine, theirs)) continue;
      const side = equal(original, mine)
        ? "theirs"
        : equal(original, theirs)
          ? "mine"
          : null;
      changes.push({
        key: kind + ":" + id,
        kind,
        id,
        original,
        mine,
        theirs,
        side,
      });
    }
  }
  return { draft, latest, changes };
}

export function merge({ latest, changes }, choices) {
  const result = { ...latest };
  for (const kind of kinds) {
    const entries = new Map(latest[kind].map((x) => [x.id, x]));
    for (const change of changes) {
      if (change.kind !== kind) continue;
      const side = choices[change.key] ?? change.side;
      if (side !== "mine" && side !== "theirs")
        throw Error("충돌한 항목에서 유지할 내용을 선택하세요.");
      const value = change[side];
      if (value) entries.set(change.id, value);
      else entries.delete(change.id);
    }
    result[kind] = [...entries.values()];
  }
  validate(result);
  return result;
}

export function copyDraft({ draft, latest }, sessionId) {
  return prepareImport(latest, encode(draft, undefined, sessionId), sessionId)
    .merged;
}
