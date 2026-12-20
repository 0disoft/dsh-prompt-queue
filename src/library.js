import { defaults, expand } from "./presets.js";

function required(value) {
  if (typeof value !== "string" || !value.trim())
    throw Error("이름과 본문을 입력하세요.");
}
function unique(values) {
  const seen = new Set();
  for (const value of values) {
    required(value);
    if (seen.has(value))
      throw Error("이름이 중복됩니다. 다른 이름을 입력하세요.");
    seen.add(value);
  }
}

// Only the built-in workflows intentionally share sources. A legacy row is
// independent even when its text happens to match a built-in prompt.
export function initial(legacy = { revision: "initial", list: [] }) {
  if (
    legacy.schema !== undefined ||
    typeof legacy.revision !== "string" ||
    !Array.isArray(legacy.list)
  )
    throw Error("Invalid legacy file");
  const sources = new Map();
  const list = [...defaults, ...legacy.list].map((p, i) => {
    expand(p);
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
          title = ["제목", "첫 문장", "핵심 정보", "쉬운 표현", "마무리", "한 줄 요약"][j];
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
  validate(doc);
  return doc;
}

export function resolvePreset(preset, library) {
  if (!Array.isArray(preset.rows) || preset.rows.length > 100)
    throw Error("최대 100행까지 추가할 수 있습니다.");
  const rows = [];
  for (const row of preset.rows) {
    const { repeat, enabled = true } = row;
    if (
      typeof enabled !== "boolean" ||
      !Number.isInteger(repeat) ||
      repeat < 1 ||
      repeat > 100
    )
      throw Error("반복 횟수는 1~100 사이 정수여야 합니다.");
    if ("text" in row === "ref" in row) throw Error("원문 연결을 확인하세요.");
    const text = "ref" in row ? library.get(row.ref)?.text : row.text;
    required(text);
    if (enabled) rows.push({ text, repeat });
  }
  if (!rows.length) throw Error("한 행 이상 사용하세요.");
  return { name: preset.name, rows };
}

export function validate(doc) {
  if (
    doc.schema !== 2 ||
    typeof doc.revision !== "string" ||
    !Array.isArray(doc.library) ||
    !Array.isArray(doc.list) ||
    !doc.list.length
  )
    throw Error("지원하지 않는 저장 형식입니다.");
  unique(doc.library.map((x) => x.id));
  unique(doc.list.map((x) => x.id));
  unique(doc.list.map((x) => x.name));
  for (const { title, text } of doc.library) {
    required(title);
    required(text);
  }
  const library = new Map(doc.library.map((x) => [x.id, x]));
  for (const p of doc.list) {
    try {
      expand(resolvePreset(p, library));
    } catch (e) {
      throw Error(p.name + " · " + e.message);
    }
  }
}

export function removeSource(doc, id, replacement) {
  const source = doc.library.find((x) => x.id === id);
  if (
    !source ||
    replacement === id ||
    (replacement && !doc.library.some((x) => x.id === replacement))
  )
    throw Error("대체할 원문을 확인하세요.");
  return {
    ...doc,
    library: doc.library.filter((x) => x.id !== id),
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
