import { t, currentLanguage } from "./i18n.js";
import { MAX_TURNS, RUN_LIMIT, measureRun } from "./wire.js";
export const koreanExamples = {
  names: [
    "공원 산책 안내",
    "독서 모임 안내",
    "표현 다듬기",
    "표현 대안 모으기",
    "공원 산책 안내와 대안",
    "독서 모임 안내와 대안",
  ],
  openers: [
    "토요일 오전 10시에 공원 입구에서 출발하는 무료 산책 모임 안내문을 세 문장으로 써 줘. 대화 안에서만 답해 줘.",
    "수요일 오후 7시에 도서관에서 열리는 무료 독서 모임 안내문을 세 문장으로 써 줘. 대화 안에서만 답해 줘.",
  ],
  steps: [
    "첫 문장에서 모임의 목적이 드러나게 고쳐 줘.",
    "처음 오는 사람이 궁금해할 질문을 두 개 골라 줘.",
    "안내문에서 확인할 수 있는 내용만으로 두 질문에 답해 줘.",
    "앞의 답변을 반영해 안내문을 더 쉽게 다듬어 줘.",
    "제목과 본문을 합친 최종 안내문만 보여 줘.",
  ],
  topics: ["제목", "첫 문장", "핵심 정보", "쉬운 표현", "마무리", "한 줄 요약"],
  tasks: [
    "안내문에 어울리는 짧은 제목을 앞서 나온 것과 다르게 하나 제안해 줘. 안내문이 없다면 동네 소풍을 주제로 해 줘.",
    "처음 오는 사람을 환영하는 새로운 첫 문장 하나를 써 줘.",
    "확인된 정보만 사용해 핵심 내용을 다른 순서로 정리해 줘.",
    "어려운 표현 한 곳을 골라 새로운 쉬운 문장으로 바꿔 줘.",
    "참여를 권하는 새로운 마무리 문장 하나를 써 줘.",
    "전체 내용을 이전과 다른 한 문장으로 요약해 줘.",
  ],
};
function preset(name, texts, counts = []) {
  return {
    name,
    rows: texts.map((text, i) => ({ text, repeat: counts[i] ?? 1 })),
  };
}
export function examplePresets({ names, openers, steps, tasks }) {
  return [
    preset(names[0], [openers[0], ...steps]),
    preset(names[1], [openers[1], ...steps]),
    preset(names[2], tasks),
    preset(names[3], tasks, [5, 2, 2, 2, 2, 2]),
  ];
}
export const defaults = examplePresets(koreanExamples);
export function turnCount({ name, rows }) {
  if (
    typeof name !== "string" ||
    !name.trim() ||
    !Array.isArray(rows) ||
    !rows.length
  )
    throw Error(t("이름과 프롬프트를 입력하세요."));
  let total = 0;
  for (const { text, repeat } of rows) {
    if (typeof text !== "string" || !text.trim())
      throw Error(t("빈 프롬프트가 있습니다."));
    if (!Number.isInteger(repeat) || repeat < 1 || total + repeat > MAX_TURNS)
      throw Error(
        t("반복 횟수는 양의 정수, 전체는 최대 {}턴입니다.", MAX_TURNS),
      );
    total += repeat;
  }
  return total;
}

const marker =
  '\n\n검토 결과를 요약한 뒤 마지막 줄에 JSON 한 줄을 추가하세요. 점검을 마쳤고 결함이 전혀 없으면 {"pq_result":"none"}, 하나라도 발견했거나 판단이 불확실하면 {"pq_result":"found"}를 적으세요. 수정한 결함도 발견에 포함합니다.';

// Parse only rows that opted in. The second alternative detects an unfinished
// or malformed declaration instead of silently submitting it as literal text.
const token =
  /\{\{input\.([\p{L}_][\p{L}\p{M}\p{N}_-]{0,63})\}\}|\{\{input\./gu;
export function inputNames(text) {
  const keys = new Set();
  for (const [, key] of text.matchAll(token)) {
    if (!key)
      throw Error(t("실행 입력 형식을 확인하세요. 예: {{input.place}}"));
    keys.add(key);
  }
  if (!keys.size)
    throw Error(t("실행 입력 형식을 확인하세요. 예: {{input.place}}"));
  return [...keys];
}

function substitute(text, values) {
  let length = 0;
  return text.replace(token, (match, key) => {
    const value = values?.get(key);
    if (!key || typeof value !== "string" || !value.trim())
      throw Error(t("모든 실행 값을 입력하세요."));
    length += value.length;
    if (length > RUN_LIMIT)
      throw Error(t("입력한 값이 포함된 본문이 8 MiB를 초과합니다."));
    return value;
  });
}

// A template is suitable for inspecting positions and imports, never submission.
export function describePlan(plan, options = {}) {
  if (plan.items || !plan.rows?.some((row) => row.inputs))
    return compilePlan(plan, options);
  const keys = new Set();
  const rows = plan.rows.map((row) => {
    if (!row.inputs) return row;
    for (const key of inputNames(row.text)) keys.add(key);
    return { ...row, inputs: false };
  });
  const outline = compilePlan({ ...plan, rows }, options);
  return Object.freeze({ ...outline, inputKeys: Object.freeze([...keys]) });
}

// One expansion for preview, import and execution. A preview edit is already
// final text and must not be interpolated or annotated a second time.
function* render(plan, values) {
  if (plan.items) {
    yield* plan.items;
    return;
  }
  turnCount(plan);
  for (const [index, row] of plan.rows.entries()) {
    const { text, step, repeat, earlyStop } = row;
    if (row.inputs) inputNames(text);
    const template =
      step === undefined ? text : text.replaceAll("{{step}}", String(step));
    const suffix = earlyStop ? resultInstruction() : "";
    const varies = step !== undefined && template.includes("{{repeat_index}}");
    let body;
    for (let i = 1; i <= repeat; i++) {
      if (i === 1 || varies) {
        body =
          (varies
            ? template.replaceAll("{{repeat_index}}", String(i))
            : template) + suffix;
        if (row.inputs) body = substitute(body, values);
      }
      yield {
        text: body,
        ...(row.task ? { task: row.task } : {}),
        ...(row.reviews?.[i]
          ? { review: true, reviewName: row.reviews[i] }
          : {}),
        origin: Object.freeze({
          part: row.part ?? 1,
          row: row.rowNumber ?? index + 1,
          iteration: i,
        }),
        ...(earlyStop ? { group: index + 1 } : {}),
      };
    }
  }
}

// Reuse a verified immutable preview only for the same session.
const checked = new WeakMap();
function resultInstruction() {
  const none = '{"pq_result":"none"}';
  const found = '{"pq_result":"found"}';
  const instruction = {
    en: `End your summary with a separate JSON line. Use ${none} only after a complete review with no findings. For any finding, including fixed issues, or any uncertainty use ${found}.`,
    "zh-Hans": `总结后最后一行单独输出 JSON。只有检查完毕且无发现时写 ${none}，有发现（含已修复）或不确定时写 ${found}。`,
    es: `Termina el resumen con una línea JSON aparte. Usa ${none} solo tras una revisión completa sin hallazgos. Si hay dudas o problemas, incluso corregidos, usa ${found}.`,
    fr: `Termine le résumé par une ligne JSON séparée. Utilise ${none} uniquement après vérification complète sans anomalie. En cas de doute ou de problème, même corrigé, utilise ${found}.`,
    hi: `सारांश की आखिरी अलग पंक्ति में JSON दें। पूरी जाँच में कुछ न मिले तभी ${none} लिखें। कोई भी समस्या (सुधारी हुई भी) या शंका हो तो ${found} लिखें।`,
  }[currentLanguage()];
  return instruction ? "\n\n" + instruction : marker;
}

/** @param {{session?:string,reviews?:number[],sizes?:Map<string,number>,values?:Record<string,string>}} [options] */
export function compilePlan(plan, options = {}) {
  const { session, reviews, sizes, values } = options;
  if (plan.inputKeys) throw Error(t("모든 실행 값을 입력하세요."));
  if (
    reviews === undefined &&
    checked.has(plan) &&
    checked.get(plan) === session
  )
    return plan;
  const { name } = plan;
  if (typeof name !== "string" || !name.trim())
    throw Error(t("목록 이름을 입력하세요."));
  const items = [];
  function* collect() {
    for (const item of render(plan, values)) {
      if (items.length >= MAX_TURNS)
        throw Error(t("전체는 최대 {}턴입니다.", MAX_TURNS));
      if (typeof item.text !== "string" || !item.text.trim())
        throw Error(items.length + 1 + t("턴 · 빈 프롬프트가 있습니다."));
      const entry = Object.freeze({
        ...item,
        review: reviews ? reviews.includes(items.length) : !!item.review,
      });
      items.push(entry);
      yield entry;
    }
  }
  const bytes = measureRun(name, collect(), session, sizes);
  if (!items.length) throw Error(t("프롬프트를 추가하세요."));
  const result = Object.freeze({ name, items: Object.freeze(items), bytes });
  checked.set(result, session);
  return result;
}
export function expandSteps(plan) {
  return compilePlan(plan).items;
}
export function expand(plan) {
  return expandSteps(plan).map((x) => x.text);
}
