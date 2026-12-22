import { t } from "./i18n.js";
import { inputNames } from "./presets.js";
import { serializeProfile, storedKeys } from "./profile.js";
import { validate } from "./library.js";
import { encode, prepareImport, checkPlans } from "./transfer.js";

const kinds = ["library", "list", "combos"];
export function equal(a, b) {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = storedKeys(a);
  return (
    keys.length === storedKeys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  );
}
// Only the editable content, repeat policy and enabled flag may differ.
// Named inputs are declared in the body, including literal built-ins when enabled.
function rowContract(row) {
  const { text, repeat, enabled, earlyStop, ...fixed } = row;
  if (text !== undefined) {
    if (row.inputs) fixed.inputKeys = inputNames(text).sort();
    if (row.variables)
      fixed.builtins = ["{{step}}", "{{repeat_index}}"].filter((key) =>
        text.includes(key),
      );
  }
  return fixed;
}

function combineRows({ original, mine, theirs }, changedSources) {
  if (!original || !mine || !theirs) return null;
  const { rows, ...header } = original;
  const { rows: local, ...mineHeader } = mine;
  const { rows: remote, ...theirHeader } = theirs;
  if (
    !equal(header, mineHeader) ||
    !equal(header, theirHeader) ||
    rows.length !== local.length ||
    rows.length !== remote.length
  )
    return null;
  const seen = new Set(),
    mineRows = [],
    theirRows = [],
    combined = [];
  for (const [i, row] of rows.entries()) {
    if (
      typeof row.rowId !== "string" ||
      !row.rowId.trim() ||
      seen.has(row.rowId) ||
      changedSources.has(row.ref)
    )
      return null;
    seen.add(row.rowId);
    const a = local[i],
      b = remote[i];
    const localEdit = !equal(row, a),
      remoteEdit = !equal(row, b);
    if (localEdit && remoteEdit) return null;
    if (localEdit || remoteEdit) {
      const changed = localEdit ? a : b;
      if (!equal(rowContract(row), rowContract(changed))) return null;
      (localEdit ? mineRows : theirRows).push(i + 1);
    }
    combined.push(localEdit ? a : b);
  }
  if (!mineRows.length || !theirRows.length) return null;
  return { combined: { ...header, rows: combined }, mineRows, theirRows };
}

export function compare(base, draft, latest) {
  const changes = [];
  const changedSources = new Set(),
    affectedLists = new Set();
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
      // Even identical edits on both sides may change a list's dependencies.
      if (
        kind !== "list" &&
        (!equal(original, mine) || !equal(original, theirs))
      ) {
        if (kind === "library") changedSources.add(id);
        else
          for (const combo of [original, mine, theirs])
            for (const part of combo?.parts ?? []) affectedLists.add(part);
      }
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
  for (const change of changes) {
    if (change.kind !== "list" || change.side || affectedLists.has(change.id))
      continue;
    const candidate = combineRows(change, changedSources);
    if (candidate) Object.assign(change, candidate, { side: "combined" });
  }
  return { draft, latest, changes };
}

export function merge({ latest, changes }, choices, sessionId) {
  const result = { ...latest };
  for (const kind of kinds) {
    const entries = new Map(latest[kind].map((x) => [x.id, x]));
    for (const change of changes) {
      if (change.kind !== kind) continue;
      const side = choices[change.key] ?? change.side;
      if (
        side !== "mine" &&
        side !== "theirs" &&
        !(side === "combined" && change.combined)
      )
        throw Error(t("충돌한 항목에서 유지할 내용을 선택하세요."));
      const value = change[side];
      if (value) entries.set(change.id, value);
      else entries.delete(change.id);
    }
    result[kind] = [...entries.values()];
  }
  validate(result);
  if (serializeProfile(result) === null)
    throw Error(t("저장할 프로필이 2 MiB를 초과합니다."));
  return checkPlans(result, sessionId);
}

export function copyDraft({ draft, latest }, sessionId) {
  return prepareImport(latest, encode(draft, undefined, sessionId), sessionId)
    .merged;
}
