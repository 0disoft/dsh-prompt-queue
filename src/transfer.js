import { t } from "./i18n.js";
import { profileLimit as limit, serializeProfile } from "./profile.js";
import { describePlan } from "./presets.js";
import { identify, validate, createPresetResolver } from "./library.js";

import {
  structureFormat,
  structure,
  readStructure,
  fillStructure,
} from "./structure.js";
export { limit };
const format = "dsh-prompt-queue";
const bytes = (text) => new TextEncoder().encode(text).length;
function checkSize(text) {
  if (bytes(text) > limit)
    throw Error(t("JSON 또는 병합 후 목록이 2 MiB를 초과합니다."));
}
function fields(value, keys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw Error(t("지원하지 않는 JSON 필드가 있습니다."));
}
function shape(data) {
  fields(data, ["format", "version", "library", "list", "combos"]);
  if (
    data.format !== format ||
    ![1, 2].includes(data.version) ||
    ![data.library, data.list, data.combos].every(Array.isArray)
  )
    throw Error(t("Prompt Queue JSON v1 또는 v2 파일을 선택하세요."));
  if (data.library.length > 2000 || data.list.length + data.combos.length > 500)
    throw Error(
      t("파일당 원문 2,000개, 목록과 조합은 합계 500개까지 가능합니다."),
    );
  for (const x of data.library) fields(x, ["id", "title", "text"]);
  for (const p of data.list) {
    fields(p, ["id", "name", "rows", "gates"]);
    if (!Array.isArray(p.rows)) throw Error(t("목록의 행을 확인하세요."));
    for (const r of p.rows)
      fields(r, [
        "rowId",
        "ref",
        "text",
        "repeat",
        "enabled",
        "variables",
        ...(data.version === 2 ? ["inputs"] : []),
        "earlyStop",
      ]);
  }
  if (
    data.version === 2 &&
    !data.list.some((p) => p.rows.some((r) => r.inputs === true))
  )
    throw Error(t("실행 입력 형식을 확인하세요. 예: {{input.place}}"));
  for (const p of data.combos)
    fields(p, ["id", "name", "parts", "partIds", "gates"]);
  for (const p of [...data.list, ...data.combos]) {
    if (p.gates !== undefined) {
      if (!Array.isArray(p.gates)) throw Error(t("검토 지점을 확인하세요."));
      for (const gate of p.gates)
        fields(gate, ["name", "rowId", "partId", "iteration", "partEnd"]);
    }
  }
  const doc = {
    schema: 2,
    revision: "",
    library: data.library,
    list: data.list,
    combos: data.combos,
  };
  validate(doc);
  return identify(doc);
}
export function checkPlans(doc, session) {
  // Bound repeated references before rendering an import preview.
  const sources = new Map(doc.library.map((x) => [x.id, x]));
  const presets = new Map(doc.list.map((x) => [x.id, x]));
  const sizes = new Map();
  const resolve = createPresetResolver(sources, presets);
  for (const p of [...doc.list, ...doc.combos]) {
    try {
      describePlan(resolve(p), { sizes, session });
    } catch (e) {
      throw Error(p.name + " · " + e.message);
    }
  }
  return doc;
}

// Copy only portable fields. IDs are local to the file, never session or run IDs.
function scope(doc, selected) {
  const all = [...doc.list, ...doc.combos];
  if (selected !== undefined && !all.some((p) => p.id === selected))
    throw Error(t("목록이 없습니다."));
  const combos = doc.combos.filter(
    (p) => selected === undefined || p.id === selected,
  );
  const used = new Set(combos.flatMap((p) => p.parts));
  const list = doc.list.filter(
    (p) => selected === undefined || p.id === selected || used.has(p.id),
  );
  const refs = new Set(list.flatMap((p) => p.rows.map((r) => r.ref)));
  for (const part of used) if (part?.ref) refs.add(part.ref);
  const sources = doc.library.filter(
    (x) => selected === undefined || refs.has(x.id),
  );
  return { list, combos, sources };
}

export function exportCounts(doc, selected) {
  const { list, combos, sources } = scope(doc, selected);
  return {
    lists: list.length,
    combos: combos.length,
    bodies:
      sources.length +
      list.reduce(
        (n, p) => n + p.rows.filter((r) => r.ref === undefined).length,
        0,
      ),
  };
}

export function encodeStructure(doc, selected) {
  const slice = scope(doc, selected);
  const text = JSON.stringify(structure(slice));
  checkSize(text);
  readStructure(JSON.parse(text));
  return text;
}

export function encode(doc, selected, session) {
  const { list, combos, sources } = scope(doc, selected);
  const ids = new Map(list.map((p, i) => [p.id, "p" + i]));
  const links = new Map(sources.map((x, i) => [x.id, "s" + i]));
  const gates = (p) =>
    p.gates?.map(({ name, rowId, partId, iteration, partEnd }) => ({
      name,
      rowId,
      partId,
      partEnd,
      iteration,
    }));
  const data = {
    format,
    version: list.some((p) => p.rows.some((r) => r.inputs)) ? 2 : 1,
    library: sources.map(({ id, title, text }) => ({
      id: links.get(id),
      title,
      text,
    })),
    list: list.map((p) => ({
      id: ids.get(p.id),
      name: p.name,
      gates: gates(p),
      rows: p.rows.map(
        ({
          rowId,
          ref,
          text,
          repeat,
          enabled,
          variables,
          inputs,
          earlyStop,
        }) => ({
          rowId,
          ...(ref === undefined ? { text } : { ref: links.get(ref) }),
          repeat,
          enabled,
          variables,
          inputs: inputs || undefined,
          earlyStop: earlyStop || undefined,
        }),
      ),
    })),
    combos: combos.map((p, i) => ({
      id: "c" + i,
      name: p.name,
      gates: gates(p),
      partIds: p.partIds,
      parts: p.parts.map((id) =>
        typeof id === "string" ? ids.get(id) : { ref: links.get(id.ref) },
      ),
    })),
  };
  const text = JSON.stringify(data);
  checkSize(text);
  checkPlans(shape(JSON.parse(text)), session);
  return text;
}

export async function prepareFileImport(doc, file, session) {
  if (file.size > limit)
    throw Error(t("2 MiB 이하의 JSON 파일을 선택하세요."));
  const bytes = await file.arrayBuffer();
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw Error(t("UTF-8로 저장한 JSON 파일을 선택하세요."));
  }
  return prepareImport(doc, text, session);
}

export function prepareImport(doc, text, session) {
  checkSize(text);
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    throw Error(t("JSON 문법을 확인하세요."));
  }
  if (input?.format === structureFormat)
    return { structure: readStructure(input) };
  return stage(doc, shape(input), session);
}

export function completeStructure(doc, structure, values, session) {
  const filled = fillStructure(structure, values);
  validate(filled);
  return stage(doc, filled, session);
}

// Only the built-in restore action receives a namespace. File imports always
// get unrelated UUIDs, even when a file is an exact copy of a starter pack.
export function stageExamples(doc, samples, session) {
  return stage(doc, samples, session, "example:" + crypto.randomUUID() + ":");
}
function stage(doc, incoming, session, prefix = "") {
  const newId = (key) => (prefix ? prefix + key : crypto.randomUUID());
  const suffix = (before, after) =>
    prefix && before !== after
      ? { exampleSuffix: after.slice(before.length) }
      : {};
  const names = new Set([...doc.list, ...doc.combos].map((x) => x.name));
  const conflicts = [];
  function rename(name) {
    let next = name,
      n = 1;
    while (names.has(next)) next = name + " (" + ++n + ")";
    if (next !== name) conflicts.push({ name, next });
    names.add(next);
    return next;
  }
  const links = new Map(incoming.library.map((x) => [x.id, newId(x.id)]));
  const ids = new Map(incoming.list.map((p) => [p.id, newId(p.id)]));
  const titles = new Set(doc.library.map((x) => x.title));
  const library = incoming.library.map((x) => {
    let title = x.title,
      n = 1;
    while (titles.has(title)) title = x.title + " (" + ++n + ")";
    titles.add(title);
    return { ...x, title, id: links.get(x.id), ...suffix(x.title, title) };
  });
  function title(p) {
    const name = rename(p.name);
    return { name, ...suffix(p.name, name) };
  }
  const list = incoming.list.map((p) => ({
    id: ids.get(p.id),
    ...title(p),
    gates: p.gates,
    rows: p.rows.map((row) =>
      row.ref ? { ...row, ref: links.get(row.ref) } : row,
    ),
  }));
  const combos = incoming.combos.map((p) => ({
    id: newId(p.id),
    ...title(p),
    gates: p.gates,
    partIds: p.partIds,
    parts: p.parts.map((id) =>
      typeof id === "string" ? ids.get(id) : { ref: links.get(id.ref) },
    ),
  }));
  const merged = {
    ...doc,
    library: [...doc.library, ...library],
    list: [...doc.list, ...list],
    combos: [...doc.combos, ...combos],
  };
  checkSize(JSON.stringify(merged));
  if (merged.revision.length < 36 && serializeProfile(merged) === null)
    throw Error(t("저장할 프로필이 2 MiB를 초과합니다."));
  validate(merged);
  checkPlans({ library, list, combos }, session);
  return { merged, conflicts, library, list, combos };
}
