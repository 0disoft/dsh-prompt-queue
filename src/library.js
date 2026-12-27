import { t } from "./i18n.js";
import { MAX_TURNS } from "./wire.js";
import { identifyRows } from "./profile.js";
import {
  examplePresets,
  koreanExamples,
  turnCount,
  inputNames,
} from "./presets.js";

function required(value) {
  if (typeof value !== "string" || !value.trim())
    throw Error(t("이름과 본문을 입력하세요."));
}
function unique(values) {
  const seen = new Set();
  for (const value of values) {
    required(value);
    if (seen.has(value))
      throw Error(t("이름이 중복됩니다. 다른 이름을 입력하세요."));
    seen.add(value);
  }
}

// Only the built-in workflows intentionally share sources. A legacy row is
// independent even when its text happens to match a built-in prompt.
export function initial(
  legacy = { revision: "initial", list: [] },
  examples = koreanExamples,
) {
  if (
    legacy.schema !== undefined ||
    typeof legacy.revision !== "string" ||
    !Array.isArray(legacy.list)
  )
    throw Error("Invalid legacy file");
  const sources = new Map();
  const legacyNames = new Set(legacy.list.map((p) => p.name));
  const builtins = examplePresets(examples);
  const list = [...builtins, ...legacy.list].flatMap((p, i) => {
    // Skip before creating sources, but keep the original ID slots.
    if (i < builtins.length && legacyNames.has(p.name)) return [];
    turnCount(p);
    const id = i < 4 ? ["minor", "major", "audit", "deep"][i] : "legacy-" + i;
    return {
      id,
      name: p.name,
      rows: p.rows.map(({ text, repeat }, j) => {
        let ref = id + "-" + j,
          title = p.name + " · " + (j + 1);
        if (i < 2 && j) {
          ref = "step-" + j;
          title = text;
        }
        if (i === 2 || i === 3) {
          ref = "review-" + j;
          title = examples.topics[j];
        }
        if (!sources.has(ref)) sources.set(ref, { id: ref, title, text });
        return { ref, repeat };
      }),
    };
  });
  const doc = {
    schema: 2,
    revision: legacy.revision,
    library: [...sources.values()],
    list,
  };
  return withCombinations(doc, examples.names);
}

// Missing means an older profile. An empty array means the user removed them.
// Deterministic IDs keep two tabs reading the same legacy revision in sync.
// Newly inserted rows and occurrences always receive a fresh UUID.
export function identify(doc) {
  return {
    ...doc,
    list: doc.list.map((p) => ({
      ...p,
      rows: identifyRows(p.rows),
    })),
    combos: doc.combos.map((p) => ({
      ...p,
      partIds:
        p.partIds === undefined ? p.parts.map((_, i) => "p" + i) : p.partIds,
    })),
  };
}
export function withCombinations(doc, names = koreanExamples.names) {
  if (doc.combos !== undefined) {
    validate(doc);
    return identify(doc);
  }
  const combos = [];
  const list = new Map(doc.list.map((p) => [p.id, p]));
  const library = new Map(doc.library.map((x) => [x.id, x]));
  for (const [base, label] of [
    ["minor", names[4]],
    ["major", names[5]],
  ]) {
    const combo = {
      id: base + "-full",
      name: label,
      parts: [base, "deep"],
    };
    if (doc.list.some((p) => p.name === combo.name || p.id === combo.id))
      continue;
    if (!list.has(base) || !list.has("deep")) continue;
    try {
      turnCount(resolvePreset(combo, library, list));
    } catch {
      continue;
    }
    combos.push(combo);
  }
  const result = { ...doc, combos };
  validate(result);
  return identify(result);
}

function reviewed(preset, rows) {
  const gates = preset.gates === undefined ? [] : preset.gates;
  if (!Array.isArray(gates) || gates.length > 100)
    throw Error(t("검토 지점은 최대 100개입니다."));
  for (const gate of gates) {
    required(gate.name);
    if (gate.name.length > 80)
      throw Error(t("검토 이름은 80자까지 입력하세요."));
    if (preset.parts) required(gate.partId);
    let row;
    if (gate.partEnd === true) {
      if (
        !preset.parts ||
        gate.rowId !== undefined ||
        gate.iteration !== undefined
      )
        throw Error(t("목록 끝 검토 대상을 확인하세요."));
      row = rows.findLast((r) => r.partId === gate.partId);
    } else {
      if (gate.partEnd !== undefined) throw Error(t("검토 위치를 확인하세요."));
      required(gate.rowId);
      row = rows.find(
        (r) => r.rowId === gate.rowId && r.partId === gate.partId,
      );
    }
    const iteration =
      gate.iteration === undefined ? row?.repeat : gate.iteration;
    if (
      !row ||
      !Number.isInteger(iteration) ||
      iteration < 1 ||
      iteration > row.repeat
    )
      throw Error(
        t("검토 지점 «") + gate.name + t("»의 대상을 다시 지정하세요."),
      );
    row.reviews = {
      ...row.reviews,
      [iteration]: [row.reviews?.[iteration], gate.name]
        .filter(Boolean)
        .join(" · "),
    };
  }
  return { name: preset.name, rows };
}

// Existing string parts refer to lists. Direct references use one stable row
// per occurrence so review targets survive reordering and source edits.
export function partPreset(part, library, list) {
  if (typeof part === "string") return list?.get(part);
  if (!part || typeof part.ref !== "string" || Object.keys(part).length !== 1)
    return;
  const source = library.get(part.ref);
  if (source)
    return {
      name: source.title,
      rows: [{ rowId: "r0", ref: part.ref, repeat: 1 }],
    };
}

// Scope reuse to one document pass. Each occurrence still gets its own
// row objects so combo review gates cannot change another occurrence.
export function createPresetResolver(library, list) {
  const plans = new WeakMap();
  return (preset) => resolve(preset, library, list, plans);
}

export function resolvePreset(preset, library, list) {
  return resolve(preset, library, list, undefined);
}

function resolve(preset, library, list, plans) {
  if (plans?.has(preset)) return plans.get(preset);
  if ("parts" in preset) {
    if (
      "rows" in preset ||
      !Array.isArray(preset.parts) ||
      !preset.parts.length ||
      preset.parts.length > 100
    )
      throw Error(t("조합에 프롬프트나 목록을 1~100개 연결하세요."));
    if (preset.partIds !== undefined) {
      if (
        !Array.isArray(preset.partIds) ||
        preset.partIds.length !== preset.parts.length
      )
        throw Error(t("조합 연결 ID를 확인하세요."));
      unique(preset.partIds);
    }
    const rows = [];
    for (const [part, id] of preset.parts.entries()) {
      const child = partPreset(id, library, list);
      if (!child || "parts" in child)
        throw Error(t("연결된 목록이나 프롬프트를 찾을 수 없습니다."));
      rows.push(
        ...resolve(
          child,
          library,
          undefined,
          typeof id === "string" ? plans : undefined,
        ).rows.map((row) => ({
          ...row,
          part: part + 1,
          partId: preset.partIds?.[part],
        })),
      );
      if (rows.length > MAX_TURNS)
        throw Error(t("최대 {}턴까지 실행할 수 있습니다.", MAX_TURNS));
    }
    return reviewed(preset, rows);
  }
  if (!Array.isArray(preset.rows) || preset.rows.length > 100)
    throw Error(t("최대 100행까지 추가할 수 있습니다."));
  const rows = [];
  unique(preset.rows.filter((r) => r.rowId !== undefined).map((r) => r.rowId));
  for (const [index, row] of preset.rows.entries()) {
    const { repeat, enabled = true } = row;
    if (
      typeof enabled !== "boolean" ||
      !Number.isInteger(repeat) ||
      repeat < 1 ||
      repeat > MAX_TURNS
    )
      throw Error(t("반복 횟수는 1~{} 사이 정수여야 합니다.", MAX_TURNS));
    if ("text" in row === "ref" in row)
      throw Error(t("원문 연결을 확인하세요."));
    const text = "ref" in row ? library.get(row.ref)?.text : row.text;
    required(text);
    if (row.inputs !== undefined && typeof row.inputs !== "boolean")
      throw Error(t("변수 설정을 확인하세요."));
    if (row.inputs) inputNames(text);
    if (row.variables !== undefined && typeof row.variables !== "boolean")
      throw Error(t("변수 설정을 확인하세요."));
    if (
      row.earlyStop !== undefined &&
      (typeof row.earlyStop !== "boolean" ||
        (row.earlyStop && (repeat < 3 || repeat > 5)))
    )
      throw Error(t("조건부 종료는 3~5회 반복에서만 사용할 수 있습니다."));
    if (enabled)
      rows.push({
        rowNumber: index + 1,
        rowId: row.rowId,
        task: Object.freeze({
          list: preset.name,
          title: library.get(row.ref)?.title ?? index + 1 + t("행"),
        }),
        text,
        repeat,
        ...(row.inputs ? { inputs: true } : {}),
        ...(row.variables ? { step: index + 1 } : {}),
        ...(row.earlyStop ? { earlyStop: true } : {}),
      });
  }
  if (!rows.length) throw Error(t("한 행 이상 사용하세요."));
  const plan = reviewed(preset, rows);
  plans?.set(preset, plan);
  return plan;
}

export function validate(doc) {
  if (
    doc.schema !== 2 ||
    typeof doc.revision !== "string" ||
    !Array.isArray(doc.library) ||
    !Array.isArray(doc.list)
  )
    throw Error(t("지원하지 않는 저장 형식입니다."));
  unique(doc.library.map((x) => x.id));
  if (
    !Array.isArray(doc.combos) ||
    doc.list.some((p) => "parts" in p) ||
    doc.combos.some((p) => !("parts" in p))
  )
    throw Error(t("목록과 조합 형식을 확인하세요."));
  const all = [...doc.list, ...doc.combos];
  unique(all.map((x) => x.id));
  unique(all.map((x) => x.name));
  const list = new Map(doc.list.map((p) => [p.id, p]));
  for (const { title, text } of doc.library) {
    required(title);
    required(text);
  }
  const library = new Map(doc.library.map((x) => [x.id, x]));
  const resolve = createPresetResolver(library, list);
  for (const p of all) {
    try {
      turnCount(resolve(p));
    } catch (e) {
      throw Error(p.name + " · " + e.message);
    }
  }
}

export function removeSource(doc, id, replacement) {
  const source = doc.library.find((x) => x.id === id);
  if (
    !source ||
    (!replacement &&
      doc.combos.some((p) => p.parts.some((part) => part?.ref === id))) ||
    replacement === id ||
    (replacement && !doc.library.some((x) => x.id === replacement))
  )
    throw Error(t("대체할 원문을 확인하세요."));
  return {
    ...doc,
    library: doc.library.filter((x) => x.id !== id),
    combos: doc.combos.map((p) =>
      p.parts.some((part) => part?.ref === id)
        ? {
            ...p,
            parts: p.parts.map((part) =>
              part?.ref === id ? { ref: replacement } : part,
            ),
          }
        : p,
    ),
    list: doc.list.map((p) => ({
      ...p,
      rows: p.rows.map((row) => {
        if (row.ref !== id) return row;
        const { ref, ...rest } = row;
        return replacement
          ? { ...rest, ref: replacement }
          : { ...rest, text: source.text };
      }),
    })),
  };
}

export function move(rows, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= rows.length) return rows;
  const next = rows.slice();
  next.splice(target, 0, ...next.splice(index, 1));
  return next;
}
