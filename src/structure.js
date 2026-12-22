import { t } from "./i18n.js";
import { identify, validate } from "./library.js";
import { MAX_TURNS } from "./wire.js";

export const structureFormat = "dsh-prompt-queue-structure";

function requireValid(ok) {
  if (!ok) throw Error(t("구조 파일의 연결과 형식을 확인하세요."));
}
function index(value, length) {
  requireValid(Number.isInteger(value) && value >= 0 && value < length);
  return value;
}
function array(value, limit = MAX_TURNS) {
  requireValid(Array.isArray(value) && value.length <= limit);
  return value;
}
function keys(value, allowed) {
  requireValid(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => allowed.includes(key)),
  );
}

// This format has no user strings. All references are zero-based positions
// within the exported structure, including repeated occurrences of a list.
export function structure(scope) {
  const { list, combos } = identify(scope);
  const ids = new Map(list.map((p, i) => [p.id, i]));
  const refs = new Map();
  function refIndex(ref) {
    if (!refs.has(ref)) refs.set(ref, refs.size);
    return refs.get(ref);
  }
  function gates(p) {
    return p.gates?.map((g) => {
      const part = p.parts
        ? index(p.partIds.indexOf(g.partId), p.parts.length)
        : undefined;
      const child = p.parts
        ? p.parts[part]?.ref
          ? { rows: [{ rowId: "r0" }] }
          : list[index(ids.get(p.parts[part]), list.length)]
        : p;
      if (g.partEnd === true) return { part, partEnd: true };
      return {
        part,
        row: index(
          child.rows.findIndex((r) => r.rowId === g.rowId),
          child.rows.length,
        ),
        iteration: g.iteration,
      };
    });
  }
  const lists = list.map((p) => ({
    rows: p.rows.map((r) => {
      if (r.ref !== undefined) refIndex(r.ref);
      return {
        ref: refs.get(r.ref),
        repeat: r.repeat,
        enabled: r.enabled === false ? false : undefined,
      };
    }),
    gates: gates(p),
  }));
  const parts = combos.map((p) =>
    p.parts.map((id) =>
      typeof id === "string"
        ? index(ids.get(id), list.length)
        : { ref: refIndex(id.ref) },
    ),
  );
  return {
    format: structureFormat,
    version: 1,
    sources: refs.size,
    list: lists,
    combos: combos.map((p, i) => ({
      parts: parts[i],
      gates: gates(p),
    })),
  };
}

// Validate before rendering any input fields. Temporary nonempty text lets
// normal plan validation check gates and turn limits without accepting blanks.
export function readStructure(data) {
  keys(data, ["format", "version", "sources", "list", "combos"]);
  requireValid(data.format === structureFormat && data.version === 1);
  const count = index(data.sources, 2001);
  const lists = array(data.list, 500);
  const combos = array(data.combos, 500 - lists.length);
  const labels = [];
  function slot(label) {
    labels.push(label);
    return "•";
  }
  const library = Array.from({ length: count }, (_, i) => {
    const title = t("공유 원문") + " " + (i + 1);
    return { id: "s" + i, title, text: slot(title) };
  });
  const uses = library.map(() => []);
  function gates(p, partIds) {
    return array(p.gates === undefined ? [] : p.gates).map((g, i) => {
      keys(
        g,
        partIds
          ? ["part", "row", "iteration", "partEnd"]
          : ["row", "iteration"],
      );
      const name = t("검토") + " " + (i + 1);
      const partId = partIds?.[index(g.part, partIds.length)];
      if (g.partEnd !== undefined) {
        requireValid(
          g.partEnd === true &&
            g.row === undefined &&
            g.iteration === undefined,
        );
        return { name, partId, partEnd: true };
      }
      if (g.iteration !== undefined)
        requireValid(Number.isInteger(g.iteration));
      return {
        name,
        partId,
        rowId: "r" + index(g.row, MAX_TURNS),
        iteration: g.iteration,
      };
    });
  }
  const list = lists.map((p, i) => {
    keys(p, ["rows", "gates"]);
    const name = t("목록") + " " + (i + 1);
    const rows = array(p.rows).map((r, j) => {
      keys(r, ["repeat", "enabled", "ref"]);
      requireValid(
        Number.isInteger(r.repeat) &&
          (r.enabled === undefined || typeof r.enabled === "boolean"),
      );
      const row = { rowId: "r" + j, repeat: r.repeat, enabled: r.enabled };
      const location =
        name +
        " · " +
        t("{}행 · {}턴", j + 1, r.repeat) +
        (r.enabled === false ? " · " + t("사용 안 함") : "");
      if (r.ref === undefined) row.text = slot(location);
      else {
        row.ref = library[index(r.ref, count)].id;
        uses[r.ref].push(location);
      }
      return row;
    });
    return { id: "p" + i, name, rows, gates: gates(p) };
  });

  const doc = {
    schema: 2,
    revision: "",
    library,
    list,
    combos: combos.map((p, i) => {
      keys(p, ["parts", "gates"]);
      const parts = array(p.parts).map((n, j) => {
        if (typeof n === "number") return list[index(n, list.length)].id;
        keys(n, ["ref"]);
        const ref = library[index(n.ref, count)].id;
        uses[n.ref].push(t("조합") + " " + (i + 1) + " · " + (j + 1));
        return { ref };
      });
      const partIds = parts.map((_, j) => "a" + j);
      return {
        id: "c" + i,
        name: t("조합") + " " + (i + 1),
        parts,
        partIds,
        gates: gates(p, partIds),
      };
    }),
  };
  requireValid(uses.every((rows) => rows.length > 0));
  validate(doc, { portable: true });
  return { labels, doc, uses };
}

export function fillStructure({ labels, doc }, values) {
  requireValid(Array.isArray(values) && values.length === labels.length);
  let i = 0;
  function next() {
    const text = values[i++];
    if (typeof text !== "string" || !text.trim())
      throw Error(t("모든 본문을 입력하세요."));
    return text;
  }
  return {
    ...doc,
    library: doc.library.map((s) => ({ ...s, text: next() })),
    list: doc.list.map((p) => ({
      ...p,
      rows: p.rows.map((r) => (r.ref ? r : { ...r, text: next() })),
    })),
  };
}
