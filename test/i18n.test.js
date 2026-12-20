import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { languages, resolveLanguage, setLanguage, t } from "../src/i18n.js";
import { messages } from "../src/messages.js";
import { initial, validate, resolvePreset } from "../src/library.js";
import { starterLists } from "../src/starter.js";
import { compilePlan } from "../src/presets.js";
import { encode, prepareImport } from "../src/transfer.js";
import { HOLD } from "../src/wire.js";
import { initialState, checkpoint } from "../src/state.js";

test("regional tags and unsupported languages resolve predictably", () => {
  assert.deepEqual(
    [
      "en-GB",
      "ko_KR",
      "zh-CN",
      "zh-Hans",
      "hi-IN",
      "fr-CA",
      "es-MX",
      "de-DE",
    ].map(resolveLanguage),
    ["en", "ko", "zh-Hans", "zh-Hans", "hi", "fr", "es", "en"],
  );
});

test("every UI message includes five translations with intact placeholders", () => {
  const dir = new URL("../src/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => /\.jsx?$/.test(f))) {
    const code = readFileSync(new URL(file, dir), "utf8");
    for (const [, key] of code.matchAll(/\bt\(\s*"([^"]*[가-힣][^"]*)"/g)) {
      assert.ok(Object.hasOwn(messages, key.trim()), file + " " + key);
    }
  }
  for (const key of Object.values(HOLD))
    assert.ok(Object.hasOwn(messages, key));
  const variables = (s) => s.match(/\{\{\w+\}\}|\{\}/g)?.sort() ?? [];
  for (const [key, translations] of Object.entries(messages)) {
    for (const code of Object.keys(languages).filter((code) => code !== "ko")) {
      const value = translations[code];
      assert.ok(value?.trim(), key + " " + code);
      assert.doesNotMatch(value, /[가-힣]/);
      assert.deepEqual(variables(value), variables(key), key);
    }
  }
});

for (const [code, label] of Object.entries({
  en: "Park walk invitation",
  ko: "공원 산책 안내",
  "zh-Hans": "公园散步邀请",
  es: "Invitación a un paseo",
  fr: "Invitation à une balade",
  hi: "पार्क में सैर का निमंत्रण",
})) {
  test(
    code + " default prompts, conditional marker, recovery and imports",
    (ctx) => {
      ctx.after(() => setLanguage("ko"));
      setLanguage(code);
      const doc = starterLists();
      validate(doc);
      assert.equal(doc.list[0].name, label);
      const map = (rows) => new Map(rows.map((row) => [row.id, row]));
      const plans = [...doc.list, ...doc.combos].map((p) =>
        compilePlan(resolvePreset(p, map(doc.library), map(doc.list))),
      );
      assert.deepEqual(
        plans.map((p) => p.items.length),
        [6, 6, 6, 15, 21, 21],
      );
      assert.equal(plans[4].items[5].text, plans[0].items[5].text);
      assert.equal(plans[4].items[6].text, plans[2].items[0].text);
      for (const item of plans.flatMap((plan) => plan.items)) {
        assert.ok(item.text.trim());
        assert.doesNotMatch(
          item.text,
          /git status|--no-verify|commit|커밋|로드맵|roadmap|路线图|feuille de route|hoja de ruta|रोडमैप/i,
        );
      }
      if (code !== "ko") assert.doesNotMatch(JSON.stringify(doc), /[가-힣]/);
      const conditional = compilePlan({
        name: "gate",
        rows: [
          {
            text: "{{step}}.{{repeat_index}}",
            repeat: 3,
            step: 4,
            earlyStop: true,
          },
        ],
      });
      assert.match(
        conditional.items[1].text,
        /^4\.2\n\n.*"pq_result":"none".*"pq_result":"found"/,
      );
      const saved = { ...initial(), revision: "saved" };
      saved.library[0].text = "사용자 문구 {{step}} $&";
      const before = structuredClone(saved);
      assert.equal(starterLists(saved), saved);
      const imported = prepareImport(
        saved,
        encode(doc, undefined, "session"),
        "session",
      );
      assert.deepEqual(saved, before);
      assert.equal(imported.merged.library[0].text, before.library[0].text);
      assert.equal(imported.library[0].text, doc.library[0].text);
      const state = initialState({
        name: "test",
        runId: "r",
        pending: [],
        record: { state: { reason: "검토 대기", waitingReview: "검토 제목" } },
      });
      assert.equal(checkpoint(state).reason, "검토 대기");
      assert.equal(checkpoint(state).waitingReview, "검토 제목");
      assert.equal(t("다음 검토 · {} 후", "$&").includes("$&"), true);
      assert.throws(
        () => compilePlan({ name: "a", rows: [{ text: "", repeat: 1 }] }),
        { message: t("빈 프롬프트가 있습니다.") },
      );
    },
  );
}
test("an edited seed is never replaced, even before the first save", () => {
  const doc = initial();
  doc.list[0].name = "Custom";
  setLanguage("fr");
  try {
    assert.equal(starterLists(doc), doc);
  } finally {
    setLanguage("ko");
  }
});
