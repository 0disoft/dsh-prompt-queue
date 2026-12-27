import { baselineVersion, hostRow } from "./host-checks.mjs";
import { measureSearch, measureEditing } from "./search-benchmark.mjs";
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";
import {
  existsSync,
  mkdirSync,
  unlinkSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  readFileSync,
} from "node:fs";
import assert from "node:assert/strict";

const row = hostRow(process.env.PQ_HOST_ROLE ?? "baseline");
function mark(key, value = "pass") {
  row[key] = value;
  if (process.env.PQ_CHECK_FILE)
    writeFileSync(process.env.PQ_CHECK_FILE, JSON.stringify(row));
}
const dir =
  process.env.DSH_HOST_DIR ||
  join(process.env.LOCALAPPDATA, "Programs", "DeepSeek Harness");
const runner = join(dir, "DeepSeek Harness.exe");
const args = [
  "--expose-internals",
  join(
    dir,
    "resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js",
  ),
];
const root = mkdtempSync(join(tmpdir(), "pq-smoke-"));
const env = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: "1",
  DSH_HOME: join(root, "dsh"),
  PQ_SECOND_AGENT: join(root, "extra-session"),
  HOME: root,
  USERPROFILE: root,
  DEEPSEEK_API_KEY: "test-only",
};
const options = { cwd: root, env, windowsHide: true };
let server,
  browser,
  output = "";
try {
  const version = execFileSync(runner, [...args, "--version"], {
    ...options,
    timeout: 30000,
    encoding: "utf8",
  }).trim();
  console.log(process.env.PQ_HOST_ROLE ?? "baseline", "DSH", version);
  mark("version", version);
  if (process.env.PQ_HOST_ROLE !== "candidate")
    assert.equal(version, baselineVersion);
  const tar = resolve(
    "0disoft-dsh-prompt-queue-" +
      JSON.parse(readFileSync("package.json")).version +
      ".tgz",
  );
  execFileSync(runner, [...args, "plugin", "--profile", "web", "add", tar], {
    ...options,
    timeout: 90000,
  });
  const profile = join(env.DSH_HOME, "profiles/web");
  copyFileSync("scripts/fixture.mjs", join(profile, "fixture.mjs"));
  writeFileSync(
    join(profile, "cordis.patch.yml"),
    "- insert:\n    - id: pq-fixture\n      name: ./fixture.mjs\n",
  );
  server = spawn(
    runner,
    [...args, "web", "--no-open", "--host", "127.0.0.1", "--port", "0"],
    options,
  );
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (buf) => (output += buf));
  for (
    let i = 0;
    i < 900 && !output.includes("dsh web: ") && server.exitCode === null;
    i++
  )
    await sleep(100);
  const url = output.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+\/\S+)/)?.[1];
  if (!url) throw Error("boot");
  browser = await chromium.launch({ channel: "chrome" });
  const context = await browser.newContext({ locale: "en-US" });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || m.text().includes("prompt-queue"))
      console.log(m.text().slice(0, 180));
  });
  await page.goto(url);
  page.setDefaultTimeout(6000);
  await sleep(2200);

  await page
    .getByText("Continue", { exact: true })
    .first()
    .click({ timeout: 20000 })
    .catch(() => {});
  await sleep(1500);
  mark("legacy", "failed");
  await checkLegacy(page, profile);
  mark("legacy");

  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 30000 });
  const language = page.locator(".pq-language");
  const manage = async (tab = page) =>
    tab.locator(".pq-quick + .pq-actions .pq-link").click();
  const step = async (i = 0, tab = page) =>
    tab.locator(".pq-step").nth(i).click();
  const back = () => page.locator(".pq-side .pq-link").first().click();
  const gates = () => page.locator(".pq-gates button").last().waitFor();
  const search = page.locator(".pq-quick input");
  await search.waitFor();
  assert.equal(
    await page.locator(".pq-mode button").first().getAttribute("aria-pressed"),
    "true",
  );
  const nativeResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith("/prompt-queue/v2/commands") &&
      r.request().method() === "POST" &&
      r.request().postDataJSON().operation === "native",
  );
  await page.locator(".pq-quick + footer .start").click();
  const response = await nativeResponse;
  const batch = response.request().postDataJSON();
  assert.equal(batch.texts.length, 6);
  assert.match(batch.batchId, /^[0-9a-f-]{36}$/);
  const replay = await page.evaluate(async (data) => {
    const post = async (body) =>
      fetch("./prompt-queue/v2/commands", {
        method: "POST",
        headers: { "X-Prompt-Queue": "2", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    return [
      (await (await post(data)).json()).added,
      (await post({ ...data, texts: ["changed"] })).status,
    ];
  }, batch);
  assert.deepEqual(replay, [6, 422]);
  assert.equal(response.status(), 200);
  assert.equal((await response.json()).added, batch.texts.length);
  await page.locator(".pq-mode [role=status]").waitFor();
  const overflow = await page.evaluate(async (session) => {
    const r = await fetch("./prompt-queue/v2/commands", {
      method: "POST",
      headers: { "X-Prompt-Queue": "2", "Content-Type": "application/json" },
      body: JSON.stringify({
        operation: "native",
        session,
        batchId: crypto.randomUUID(),
        texts: Array(100).fill("Must not run"),
      }),
    });
    return { status: r.status, ...(await r.json()) };
  }, batch.session);
  assert.equal(overflow.status, 409);
  assert.ok(overflow.available < 100);
  await page
    .locator(".pq-window header")
    .first()
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await page
    .getByText(/pq_result/)
    .nth(batch.texts.length - 1)
    .waitFor({ timeout: 30000 });
  console.log("Native six-turn batch finished, overflow rejected");
  await page.locator('[title="Prompt Queue"]').first().click();
  await search.fill("Book club");
  await search.press("ArrowDown");
  await page
    .getByRole("option", { selected: true })
    .filter({ hasText: "21" })
    .waitFor();
  await search.fill("no matching list");
  assert.ok(await page.locator(".pq-actions .start").isDisabled());
  assert.equal(await page.locator(".pq-summary").count(), 0);
  await search.fill("");
  await manage();
  await page.getByText("＋ New list", { exact: true }).waitFor();
  async function checkDropdown(select) {
    await select.click();
    try {
      const options = await select.evaluate((menu) => {
        const styled = getComputedStyle(menu).appearance === "base-select";
        if (styled && !menu.matches(":open"))
          throw Error("Picker did not open");
        return Array.from(menu.options, (item) => {
          const { color, backgroundColor } = getComputedStyle(item);
          return {
            color,
            backgroundColor,
            text: item.textContent,
            visible: !styled || item.getClientRects().length > 0,
          };
        });
      });
      assert.ok(options.length > 0);
      for (const option of options) {
        assert.ok(option.visible && option.text.trim(), option.text);
        assert.match(option.backgroundColor, /^rgb\(/, option.text);
        assert.notEqual(option.color, option.backgroundColor, option.text);
      }
      return options;
    } finally {
      await page.keyboard.press("Escape");
    }
  }
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme });
    const options = await checkDropdown(language);
    assert.deepEqual(
      options.slice(1).map((item) => item.text),
      ["English", "简体中文", "Español", "Français", "हिन्दी", "한국어"],
    );
  }
  await page.emulateMedia({ colorScheme: null });
  assert.equal(
    await page
      .locator(".pq-window main input[placeholder]:visible")
      .last()
      .inputValue(),
    "Park walk invitation",
  );
  await page
    .getByRole("button", { name: "Import and export JSON", exact: true })
    .click();
  await page.getByText("Add default lists", { exact: true }).click();
  await page.getByText("Import preview", { exact: true }).waitFor();
  await page.getByText("Cancel import", { exact: true }).click();
  for (const [code, label, title] of [
    ["zh-Hans", "＋ 新建列表", "公园散步邀请"],
    ["hi", "＋ नई सूची", "पार्क में सैर का निमंत्रण"],
    ["es", "＋ Nueva lista", "Invitación a un paseo"],
    ["fr", "＋ Nouvelle liste", "Invitation à une balade"],
    ["ko", "＋ 새 목록", "공원 산책 안내"],
  ]) {
    await language.selectOption(code);
    await manage();
    await page.getByText(label, { exact: true }).waitFor();
    assert.equal(
      await page
        .locator(".pq-window main input[placeholder]:visible")
        .last()
        .inputValue(),
      title,
    );
    if (code !== "ko")
      assert.deepEqual(
        (await page.locator(".pq-window").innerText()).match(/[가-힣]+/g),
        ["한국어"], // Language options always display their native names.
      );
  }
  const click = (t) => page.getByText(t, { exact: true }).first().click();
  const removal = page.locator(".pq-removal[open]");
  const undoRemoval = page.getByRole("button", {
    name: "되돌리기",
    exact: true,
  });
  await click("목록 삭제");
  await removal.getByText("공원 산책 안내와 대안", { exact: true }).waitFor();
  await removal.getByText("연결 해제 후 삭제", { exact: true }).click();
  await page.getByText("공원 산책 안내와 대안 15", { exact: true }).waitFor();
  await undoRemoval.click();
  await click("목록 삭제");
  await removal.getByText("연결된 조합도 모두 삭제", { exact: true }).click();
  assert.equal(
    await page.getByText("공원 산책 안내와 대안 21", { exact: true }).count(),
    0,
  );
  await undoRemoval.click();
  await click("기본 예제 전체 삭제");
  await removal.getByText("삭제", { exact: true }).click();
  await page.getByText("목록이 없습니다.", { exact: true }).waitFor();
  assert.equal(await page.locator(".pq-side .pq-results button").count(), 0);
  await click("＋ 새 프롬프트");
  await page.getByLabel("원문 이름", { exact: true }).fill("Personal note");
  await page
    .getByLabel("공유 원문", { exact: true })
    .fill("Reply in one sentence.");
  await click("목록으로");
  await click("기본 예제 전체 삭제");
  await removal
    .getByText("삭제할 기본 예제가 없습니다.", { exact: true })
    .waitFor();
  await removal.getByText("취소", { exact: true }).click();
  // The next checks use the original, unsaved starter profile.
  await page.reload();
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await manage();
  async function measurePreview(count) {
    if (!process.argv.includes("--benchmark")) return;
    const values = await page
      .locator(".pq-window")
      .evaluate(async (root, count) => {
        const frame = () =>
          new Promise((resolve) => requestAnimationFrame(resolve));
        const button = (label) =>
          [...root.querySelectorAll("footer button")].find(
            (x) => x.textContent === label,
          );
        const values = [];
        for (let n = 0; n < 23; n++) {
          await frame();
          const start = performance.now();
          button("미리보기").click();
          await frame();
          const fields = root.querySelectorAll("main textarea");
          if (fields.length !== count) throw Error("unexpected preview size");
          fields[fields.length - 1].getBoundingClientRect();
          if (n >= 3) values.push(performance.now() - start);
          button("편집").click();
        }
        return values.sort((a, b) => a - b);
      }, count);
    if (count === 21)
      assert.ok(values[18] <= 100, "21-turn preview p95 exceeded 100 ms");
    console.log(
      "Preview",
      count,
      "p95 ms",
      values[18].toFixed(1),
      "median ms",
      values[9].toFixed(1),
    );
  }
  if (process.argv.includes("--benchmark")) {
    await measureSearch(context, page.url());
    await measureEditing(context, page.url());
  }
  await checkNavigation(context, page.url());
  const second = await page.context().newPage();
  await second.goto(page.url());
  await second
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  for (const [tab, body] of [
    [page, "keep this draft"],
    [second, "other tab"],
  ]) {
    await tab.bringToFront();
    if (tab === second) await manage(tab);
    await step(0, tab);
    await tab
      .locator(".pq-window")
      .getByText("공유 원문 편집", { exact: true })
      .first()
      .click();
    await tab.getByLabel("공유 원문", { exact: true }).fill(body);
  }
  await second.getByText("저장", { exact: true }).click();
  await second.getByText("DSH 프로필에 저장했습니다.").waitFor();
  await second.close();
  await click("저장");
  await page.getByText("저장 충돌 검토").waitFor();
  assert.equal(
    await page.getByText("병합 저장", { exact: true }).isDisabled(),
    true,
  );
  await click("초안으로 돌아가기");
  const undo = page.getByRole("button", { name: "되돌리기", exact: true });
  const redo = page.getByRole("button", { name: "다시 적용", exact: true });
  await undo.click();
  assert.notEqual(
    await page.getByLabel("공유 원문", { exact: true }).inputValue(),
    "keep this draft",
  );
  await redo.click();
  assert.equal(
    await page.getByLabel("공유 원문", { exact: true }).inputValue(),
    "keep this draft",
  );
  await click("저장");
  await click("내 초안");
  await click("병합 저장");
  await page.getByText("DSH 프로필에 저장했습니다.").waitFor();
  assert.ok(await undo.isDisabled());
  assert.ok(await redo.isDisabled());
  await step();
  assert.equal(
    await page.locator(".pq-window textarea").first().inputValue(),
    "keep this draft",
  );
  await back();
  await click("표현 대안 모으기 15");
  await measurePreview(15);
  await click("공원 산책 안내와 대안 21");
  await measurePreview(21);
  const track = page.locator(".pq-track button");
  assert.deepEqual(await track.allTextContents(), ["1–6턴", "7–21턴"]);
  await track.last().click();
  assert.ok(
    await page
      .getByLabel("2번째 목록", { exact: true })
      .evaluate((el) => el === document.activeElement),
  );
  await page.locator(".pq-at-end").first().click();
  assert.match(
    await page
      .getByLabel("1번 검토 대상")
      .evaluate((el) => el.selectedOptions[0].textContent),
    /6턴 .*목록 끝/,
  );
  await page.getByLabel("1번 검토 삭제").click();
  await click("목록 고정");
  await page.getByText("고정 해제", { exact: true }).waitFor();
  await gates();
  await click("＋ 검토 지점");
  await page.getByLabel("1번 검토 이름").fill("초안 뒤");
  await click("＋ 검토 지점");
  await page.getByLabel("2번 검토 이름").fill("안내문 목록 끝");
  await page
    .getByLabel("2번 검토 대상")
    .selectOption({ label: "6턴 · 1. 공원 산책 안내 목록 끝" });
  const gateSummary = "최대 21턴 · 검토 1턴 후 초안 뒤, 6턴 후 안내문 목록 끝";
  await page.getByText(gateSummary, { exact: true }).waitFor();
  await click("저장");
  await page.getByText("DSH 프로필에 저장했습니다.").waitFor();
  await page.reload();
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await manage();
  await page
    .locator(".pq-results section")
    .getByText("공원 산책 안내와 대안 21", { exact: true })
    .click();
  await page.locator(".pq-target").waitFor();
  await page.getByText(gateSummary, { exact: true }).waitFor();
  await click("미리보기");
  await page
    .getByLabel("6턴 후 검토 안내문 목록 끝", { exact: true })
    .uncheck();
  await page
    .getByText("최대 21턴 · 검토 1턴 후 초안 뒤", { exact: true })
    .waitFor();
  const savedReview = page.getByLabel("6턴 후 검토 안내문 목록 끝", { exact: true });
  const temporaryReview = page.locator(".pq-preview input[type=checkbox]").nth(1);
  await temporaryReview.check();
  const lastField = page.locator(".pq-preview textarea").last();
  const lastText = await lastField.inputValue();
  await lastField.fill("");
  assert.ok(await savedReview.isDisabled());
  assert.equal(await savedReview.isChecked(), false);
  assert.equal(await temporaryReview.isChecked(), true);
  await lastField.fill(lastText);
  assert.ok(await savedReview.isEnabled());
  assert.equal(await savedReview.isChecked(), false);
  assert.equal(await temporaryReview.isChecked(), true);
  await click("편집");
  await page.getByText(gateSummary, { exact: true }).waitFor();
  await click("미리보기");
  const steps = page.locator(".pq-window textarea");
  assert.equal(await steps.count(), 21);
  await page.locator(".pq-preview .pq-track button").last().click();
  assert.ok(
    await steps.nth(18).evaluate((el) => el === document.activeElement),
  );
  assert.equal(
    await steps.nth(5).inputValue(),
    "제목과 본문을 합친 최종 안내문만 보여 줘.",
  );
  assert.match(await steps.nth(10).inputValue(), /안내문에 어울리는 짧은 제목/);
  await click("편집");
  await page
    .getByRole("button", { name: "JSON 가져오기 · 내보내기", exact: true })
    .click();
  await page
    .getByText("목록 2 · 조합 1 · 본문 12개 포함", { exact: true })
    .waitFor();
  const layoutDownload = page.waitForEvent("download");
  await page
    .locator(".pq-transfer[open]")
    .getByText(/개인정보/)
    .waitFor();
  await click("구조만 공유");
  const structureFile = await layoutDownload;
  assert.equal(
    structureFile.suggestedFilename(),
    "prompt-queue-structure.json",
  );
  const path = await structureFile.path();
  const raw = readFileSync(path, "utf8");
  assert.doesNotMatch(raw, /공원|keep this draft|초안 뒤|minor|review-|본문/);
  await page.getByLabel("JSON 파일").setInputFiles(path);
  const fillForm = page.locator(".pq-fill");
  const previewStructure = page.getByRole("button", {
    name: "미리보기",
    exact: true,
  });
  await fillForm.waitFor();
  assert.ok(await previewStructure.isDisabled());
  for (let i = 1; i <= 12; i++) {
    if (i === 7) await fillForm.getByText("다음", { exact: true }).click();
    await fillForm
      .getByLabel("공유 원문 " + i, { exact: true })
      .fill("Walk " + i);
  }
  await previewStructure.click();
  await click("편집");
  assert.equal(
    await fillForm.getByLabel("공유 원문 12", { exact: true }).inputValue(),
    "Walk 12",
  );
  await previewStructure.click();
  await click("조합 1");
  assert.equal(await page.locator(".pq-window li").count(), 21);
  assert.equal(
    await page.locator(".pq-window li").first().textContent(),
    "Walk 1",
  );
  await click("목록에 추가");
  await page.getByText("조합 1 21", { exact: true }).waitFor();
  await undo.click();
  assert.equal(await page.getByText("조합 1 21", { exact: true }).count(), 0);
  await page
    .getByRole("button", { name: "JSON 가져오기 · 내보내기", exact: true })
    .click();
  const download = page.waitForEvent("download");
  await click("선택 내보내기");
  const file = await (await download).path();
  await page.getByLabel("JSON 파일").setInputFiles(file);
  await click("공원 산책 안내와 대안 (2)");
  assert.equal(await page.locator(".pq-window li").count(), 21);
  await click("목록에 추가");
  await page
    .getByText("공원 산책 안내와 대안 (2) 21", { exact: true })
    .waitFor();
  await undo.click();
  assert.equal(
    await page
      .getByText("공원 산책 안내와 대안 (2) 21", { exact: true })
      .count(),
    0,
  );
  await redo.click();
  assert.equal(
    await page.getByLabel("목록 이름", { exact: true }).inputValue(),
    "공원 산책 안내와 대안 (2)",
  );
  await click("＋ 새 프롬프트");
  await page.getByLabel("원문 이름", { exact: true }).fill("Closing note");
  await page
    .getByLabel("공유 원문", { exact: true })
    .fill("End with a short summary.");
  await click("목록으로");
  await click("＋ 새 조합");
  await click("＋ 프롬프트 연결");
  await page.getByLabel("원문 제목 검색", { exact: true }).fill("Closing note");
  await page
    .locator(".pq-picker[open]")
    .getByRole("option", { name: /Closing note/ })
    .click();
  await page.getByText("기본 큐에 1턴 추가", { exact: true }).waitFor();
  await page.locator(".pq-material .pq-link").first().click();
  await page.getByLabel("2번째 목록", { exact: true }).selectOption("major");
  await page.getByText("기본 큐에 7턴 추가", { exact: true }).waitFor();
  await click("저장");
  await page.getByText("DSH 프로필에 저장했습니다.").waitFor();
  await page.reload();
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await manage();
  await click("새 조합 7");
  assert.match(
    await page
      .locator(".pq-parts-row select")
      .first()
      .evaluate((el) => el.selectedOptions[0].textContent),
    /Closing note/,
  );
  await page
    .getByRole("button", { name: "프롬프트 보관함", exact: true })
    .click();
  await page.getByLabel("원문 제목 검색", { exact: true }).fill("Closing note");
  await page
    .locator(".pq-picker[open]")
    .getByRole("option", { name: /Closing note/ })
    .click();
  assert.ok(
    await page
      .getByRole("button", { name: "프롬프트 삭제", exact: true })
      .isDisabled(),
  );
  await click("목록으로");
  await page
    .locator(".pq-parts-row")
    .first()
    .getByText("제거", { exact: true })
    .click();

  await page.locator(".pq-attach").selectOption("0");
  await checkDropdown(page.getByLabel("1번째 목록", { exact: true }));
  await page.getByLabel("1번째 목록", { exact: true }).selectOption("major");
  await page.getByLabel("2번째 목록", { exact: true }).selectOption("deep");
  await page.getByText("기본 큐에 21턴 추가", { exact: true }).waitFor();
  await click("표현 다듬기 6");
  await step();
  await page
    .locator(".pq-window")
    .getByText("공유 원문 편집", { exact: true })
    .first()
    .click();
  await page.getByLabel("공유 원문", { exact: true }).fill("Shared check");
  const impact = page.locator(".pq-impact");
  await impact.locator("article").first().waitFor();
  assert.equal(await impact.locator("summary").count(), 0);
  await impact.getByText("1행 · 1–5턴", { exact: true }).waitFor();
  assert.ok(
    (await impact
      .getByText("구간 2 · 1행 · 7–11턴", { exact: true })
      .count()) >= 2,
  );
  await page.getByLabel("공유 원문", { exact: true }).fill("");
  await impact.locator("[role=alert]").first().waitFor();
  await page.getByLabel("공유 원문", { exact: true }).fill("Shared check");
  await impact.getByText("1행 · 1–5턴", { exact: true }).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await click("사본으로 분리");
  const detached = page.locator(".pq-inspect textarea");
  assert.equal(await detached.inputValue(), "Shared check");
  assert.ok(await detached.isEditable());
  await undo.click();
  assert.equal(
    await page.getByLabel("공유 원문", { exact: true }).inputValue(),
    "Shared check",
  );
  await click("목록으로");
  await back();
  await click("표현 대안 모으기 15");
  await click("미리보기");
  assert.deepEqual(
    await page
      .locator(".pq-window textarea")
      .evaluateAll((nodes) => nodes.slice(0, 5).map((n) => n.value)),
    Array(5).fill("Shared check"),
  );
  await click("편집");
  await page.locator(".pq-tools button").first().waitFor();
  await click("목록 복제");
  await step();
  await page.getByLabel("1번 아래로").click();
  await page.getByLabel("2번 사용").uncheck();
  await page.getByText("기본 큐에 10턴 추가", { exact: true }).waitFor();
  await back();
  await click("＋ 새 목록");
  await page.getByLabel("목록 이름", { exact: true }).fill("Test");
  await page.locator(".pq-window textarea").fill("Reply OK only.");
  if (process.argv.includes("--benchmark")) {
    await page.locator(".pq-window input[type=number]").fill("100");
    await measurePreview(100);
  }
  await page.locator(".pq-window input[type=number]").fill("5");
  await gates();
  await click("＋ 검토 지점");
  const target = page.getByLabel("1번 검토 대상", { exact: true });
  await checkDropdown(target);
  const repeat = page.locator(".pq-window input[type=number]");
  await target.selectOption({ index: 0 });
  await repeat.fill("1");
  assert.match(await target.locator("option:checked").innerText(), /1회차$/);
  await repeat.fill("5");
  assert.match(await target.locator("option:checked").innerText(), /1회차$/);
  await target.selectOption({ index: 1 });
  await repeat.fill("1");
  assert.match(await target.locator("option:checked").innerText(), /대상 없음/);
  assert.ok(await page.locator(".pq-window footer button.start").isDisabled());
  await click("검토 삭제");
  await repeat.fill("5");
  await page.getByLabel("연속 2회 미발견 시 종료").check();
  await click("미리보기");
  assert.match(
    await page.locator(".pq-window main textarea").first().inputValue(),
    /pq_result/,
  );
  const first = page.locator(".pq-window main textarea").first();
  await first.fill("One-time literal {{step}}");
  await page
    .getByText(/수정으로 조건부 반복 제외/)
    .first()
    .waitFor();
  await click("편집");
  await click("미리보기");
  await click("실행 요약");
  const opt = page.getByLabel("실행 요약 보관");
  await opt.waitFor();
  const picks = page.locator(".pq-run-compare select");
  assert.equal(await picks.count(), 0);
  assert.equal(await opt.isChecked(), false);
  await opt.click();
  await page
    .locator(".pq-picker input[type=checkbox]:checked:enabled")
    .waitFor();
  await page.getByText("요약 새로고침", { exact: true }).waitFor();
  await click("요약 닫기");
  assert.ok(
    await page.getByText("기본 큐에 5턴 추가", { exact: true }).isDisabled(),
  );
  await page
    .locator(".pq-admission[role=alert]")
    .filter({ hasText: /고급 실행/ })
    .waitFor();
  await page.locator(".pq-mode button").last().click();
  await click("고급 실행 시작 · 5턴");
  await page
    .locator(".pq-run")
    .getByText(/자동 종료로 3턴 절약/)
    .waitFor({ timeout: 45000 });
  await page
    .locator(".pq-run")
    .getByText(/2\/5 · 완료/)
    .waitFor();
  await click("실행 요약");
  await page
    .getByText(/정상 종료 · 완료 2\/5 · 사용자 생략 0 · 자동 생략 3/)
    .click();
  assert.equal(await page.locator(".pq-log-row[aria-pressed=true]").count(), 1);
  assert.equal(await page.getByText(/모델 미발견 보고/).count(), 2);
  await click("요약 닫기");
  await page.locator(".pq-window input[type=number]").fill("2");
  await click("＋ 프롬프트");
  await page.locator(".pq-window textarea").last().fill("Reply OK again.");
  await step();
  await page.getByLabel("변수 사용", { exact: true }).first().check();
  await page
    .locator(".pq-window textarea")
    .first()
    .fill("Reply OK {{step}}.{{repeat_index}}");
  await click("변경 비교");
  const changes = page.getByRole("dialog", { name: "변경 비교" });
  await changes
    .locator(".pq-changes")
    .getByText(/변경 3턴/)
    .waitFor();
  await changes.getByText("닫기", { exact: true }).click();
  await click("저장");
  await page.getByText("DSH 프로필에 저장했습니다.").waitFor({ timeout: 5000 });
  await click("미리보기");
  assert.equal(
    await page.locator(".pq-window textarea").nth(1).inputValue(),
    "Reply OK 1.2",
  );
  await page.locator(".pq-window textarea").last().fill("Reply OK this time.");
  await page.getByLabel("1턴 후 검토").check();
  await click("고급 실행 시작 · 3턴");

  await page.locator(".pq-window [role=status]").getByText("Test").waitFor();
  await page
    .getByText("검토 대기", { exact: true })
    .waitFor({ timeout: 45000 });
  await page
    .getByText(/1\/3 · 다음 전송 보류/)
    .first()
    .waitFor();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await other
    .getByText(/다른 창에서 이 세션을 실행 중입니다/)
    .waitFor({ timeout: 15000 });
  assert.equal(await other.getByText("실행 복구", { exact: true }).count(), 0);
  assert.equal(await other.locator(".pq-recovery-option").count(), 0);
  await other.close();
  await page.reload();
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await page.getByText("실행 복구", { exact: true }).waitFor();
  const projection = page.locator(".pq-recovery-target");
  await projection.getByText("승인 후 다음 전송", { exact: true }).waitFor();
  assert.equal(
    await projection.locator(".pq-recovery-text").textContent(),
    "Reply OK 1.2",
  );
  assert.match(
    await page.locator(".pq-recovery-option span").innerText(),
    /완료 1\/3.*건너뜀 0.*대기 2/,
  );
  assert.match(
    await page.locator(".pq-restore .pq-remaining li").innerText(),
    /Reply OK this time/,
  );
  let rejectRecovery = true;
  await page.route("**/prompt-queue/v2/commands", async (route) => {
    const request = route.request();
    if (
      rejectRecovery &&
      request.method() === "POST" &&
      request.postDataJSON().action === "recover"
    ) {
      rejectRecovery = false;
      await route.fulfill({ status: 409, body: "" });
    } else await route.continue();
  });
  await click("실행 복구");
  await page.locator(".pq-restore [role=alert]").waitFor();
  assert.equal(rejectRecovery, false);
  await page.getByText("선택한 작업 · 실행 복구").waitFor();
  await click("실행 복구");
  await page.locator(".pq-window[open] .pq-run").waitFor();
  await page
    .getByText("검토 대기", { exact: true })
    .waitFor({ timeout: 15000 });
  await click("다음 지시 삽입");
  await page.getByLabel("실행 메시지").fill("Reply OK in between.");
  await click("적용");
  await page
    .locator(".pq-pending")
    .getByText("Reply OK in between.", { exact: true })
    .waitFor();
  await page.getByLabel("대기 1번 아래로").click();
  await page
    .locator(".pq-pending")
    .getByText("수정", { exact: true })
    .first()
    .click();
  await page.getByLabel("실행 메시지").fill("Reply OK edited.");
  await click("적용");
  await page
    .locator(".pq-pending")
    .getByText("건너뛰기", { exact: true })
    .last()
    .click();
  await page.getByText("완료 1 · 건너뜀 1 · 대기 2").waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.pqCopied = text;
        },
      },
    });
  });
  await page.locator(".pq-run .pq-diagnostic button").click();
  const copied = await page.evaluate(() => JSON.parse(window.pqCopied));
  assert.deepEqual(copied, {
    version: JSON.parse(readFileSync("package.json")).version,
    mode: "advanced",
    step: 3,
    reason: "review",
  });
  await click("승인 후 계속");
  await page
    .getByText(/3\/4 · 완료/)
    .first()
    .waitFor({ timeout: 45000 });
  await page.reload();
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await manage();
  await page
    .locator(".pq-results section")
    .getByText("Test 3", { exact: true })
    .waitFor();
  await page.getByText("새 조합 21", { exact: true }).waitFor();
  await page
    .getByText("공원 산책 안내와 대안 (2) 21", { exact: true })
    .waitFor();
  await click("표현 대안 모으기 15");
  await step();
  assert.equal(
    await page.locator(".pq-window textarea").first().inputValue(),
    "Shared check",
  );
  await back();
  await click("Test 3");
  await step(1);
  assert.equal(
    await page.locator(".pq-window textarea").last().inputValue(),
    "Reply OK again.",
  );
  await step();
  assert.equal(
    await page.locator(".pq-window input[type=number]").first().inputValue(),
    "2",
  );
  await back();
  await click("목록 고정");
  await page.getByText("고정 해제", { exact: true }).waitFor();
  await click("닫기");
  await page.locator('[title="Prompt Queue"]').first().click();
  await manage();
  await page
    .locator(".pq-results section")
    .filter({ hasText: "고정" })
    .getByText("Test 3", { exact: true })
    .click();
  await page.getByText("최대 3턴 · 검토 없음", { exact: true }).waitFor();
  assert.ok((await page.locator(".pq-target").textContent()).length > 8);
  await page.locator(".pq-mode button").last().click();
  await click("고급 실행 시작 · 3턴");
  await page
    .getByText(/턴 종료 대기/)
    .first()
    .waitFor();
  await click("일시정지");
  await click("재개");
  mark("recovery", "failed");
  await click("남은 전송 중단");
  await page
    .getByText(/0\/3 · 중단됨/)
    .first()
    .waitFor();
  await sleep(3000);
  assert.equal(
    await page.locator('[title="Prompt Queue"]').first().innerText(),
    "PQ 0/3",
  );
  await click("고급 실행 시작 · 3턴");
  await page
    .getByText(/턴 종료 대기/)
    .first()
    .waitFor();
  await page.reload();
  await sleep(4500);
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await page.getByText("저장된 실행 · Test").waitFor();
  if (await page.getByText(/DSH에 처리 중인 요청/).count()) {
    await sleep(4500);
    await click("기록 다시 확인");
  }
  await page
    .getByText(/DSH 기록에서 직전 요청의 정상 종료를 확인했습니다/)
    .waitFor({ timeout: 15000 });
  await click("실행 복구");
  await page.locator(".pq-window[open] .pq-run").waitFor();
  await page
    .getByText("완료 1 · 건너뜀 0 · 대기 2")
    .waitFor({ timeout: 15000 });
  await click("재개");
  mark("recovery");
  mark("cancel", "failed");
  const cancel = page.getByText("현재 턴 취소", { exact: true });
  page.once("dialog", (dialog) => dialog.accept());
  await cancel.click({ timeout: 15000 });
  await page
    .locator(".pq-run")
    .getByText(/취소 요청 · 남은 전송 중단|턴 종료 · aborted|중지 · DSH 오류/)
    .first()
    .waitFor({ timeout: 15000 });
  assert.equal(
    await page.locator('[title="Prompt Queue"]').first().innerText(),
    "PQ 1/3",
  );
  await click("실행 요약");
  await page.locator(".pq-picker .pq-log-row").first().waitFor();
  assert.match(
    await page.locator(".pq-picker .pq-log-row").first().innerText(),
    /취소/,
  );
  mark("cancel");
  await picks.first().selectOption("0");
  assert.ok(await picks.last().locator('option[value="0"]').isDisabled());
  await picks.last().selectOption("1");
  const comparison = page.locator(".pq-run-compare .pq-totals");
  await comparison.waitFor();
  assert.equal(await comparison.locator("tbody tr").count(), 6);
  await click("비교 해제");
  assert.equal(await comparison.count(), 0);
  await picks.first().selectOption("1");
  await picks.last().selectOption("0");
  await comparison.waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await opt.click();
  await page.getByText("저장된 요약이 없습니다.", { exact: true }).waitFor();
  assert.equal(await opt.isChecked(), false);
  assert.equal(await picks.count(), 0);
  assert.equal(await comparison.count(), 0);
  await click("요약 닫기");
  mark("settings", "failed");
  const settings = await openSettings(context, url);
  mark("settings");
  await checkRowMerge(settings, context, url);
  const manager = settings.locator(".pq-settings");
  await manager.locator(".pq-step").first().click();
  assert.equal(await manager.locator(".pq-inspect textarea").count(), 1);
  assert.equal(
    await manager
      .getByText(/기본 큐에 \d+턴 추가|고급 실행 시작 · \d+턴/)
      .count(),
    0,
  );
  await manager.locator(".pq-side .pq-link").first().click();
  await manager.getByText("＋ 새 목록", { exact: true }).click();
  await manager.getByLabel("목록 이름").fill("Settings test");
  const body = manager.locator(".pq-inspect textarea");
  const undoEdit = manager.getByRole("button", {
    name: "되돌리기",
    exact: true,
  });
  const redoEdit = manager.getByRole("button", {
    name: "다시 적용",
    exact: true,
  });
  await body.pressSequentially("Reply OK only.");
  await undoEdit.click();
  assert.equal(await body.inputValue(), "");
  assert.equal(
    await manager.getByLabel("목록 이름").inputValue(),
    "Settings test",
  );
  await redoEdit.click();
  assert.equal(await body.inputValue(), "Reply OK only.");
  await manager.getByText("행 복제", { exact: true }).click();
  await manager.getByText("삭제", { exact: true }).click();
  assert.equal(await manager.locator(".pq-step").count(), 1);
  await undoEdit.click();
  assert.equal(await manager.locator(".pq-step").count(), 2);
  await redoEdit.click();
  assert.equal(await manager.locator(".pq-step").count(), 1);
  await settings.route(
    "**/prompt-queue/presets",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await manager.getByText("저장", { exact: true }).click();
  await manager.getByText(/저장소를 확인하세요/).waitFor();
  await undoEdit.click();
  assert.equal(await manager.locator(".pq-step").count(), 2);
  await redoEdit.click();
  await manager.getByText("저장", { exact: true }).click();
  await manager
    .getByText("DSH 프로필에 저장했습니다.", { exact: true })
    .waitFor();
  assert.ok(await undoEdit.isDisabled());
  assert.ok(await redoEdit.isDisabled());
  const backToList = manager
    .locator(".pq-side")
    .getByText("목록으로", { exact: true });
  if (await backToList.isVisible()) await backToList.click();
  await manager.getByText("＋ 새 목록", { exact: true }).click();
  await manager.getByLabel("목록 이름").fill("Walk inputs");
  await body.fill("Walk {{input.place}} / {{input.place}}");
  mark("inputs", "failed");
  await manager.getByLabel("실행 입력", { exact: true }).check();
  await manager.getByText("저장", { exact: true }).click();
  await manager
    .getByText("DSH 프로필에 저장했습니다.", { exact: true })
    .waitFor();
  await settings.reload();
  await settings
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  const field = settings.locator(".pq-quick input");
  await settings.locator(".pq-mode button").last().click();
  await field.fill("Settings test");
  let starts = 0,
    lastStart;
  settings.on("request", (request) => {
    if (
      request.url().endsWith("/prompt-queue/v2/commands") &&
      request.method() === "POST" &&
      request.postDataJSON().action === "start"
    ) {
      starts++;
      lastStart = request.postDataJSON().payload.plan;
    }
  });
  await field.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await field.press("Enter");
  await settings
    .locator(".pq-run")
    .getByText(/1\/1 · 완료/)
    .waitFor({ timeout: 20000 });
  assert.equal(starts, 1);
  await settings.reload();
  await settings
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await settings.locator(".pq-mode button").last().click();
  await field.fill("Walk inputs");
  await field.press("Enter");
  const prompt = settings.locator(".pq-inputs");
  await prompt.waitFor();
  assert.equal(await prompt.locator("textarea").count(), 1);
  const value = prompt.getByLabel("place", { exact: true });
  await value.fill("  ");
  const showInputs = settings.getByRole("button", {
    name: "미리보기",
    exact: true,
  });
  assert.ok(await showInputs.isDisabled());
  await value.fill("discard");
  await settings.getByRole("button", { name: "취소", exact: true }).click();
  await field.fill("Walk inputs");
  await field.press("Enter");
  assert.equal(await value.inputValue(), "");
  await value.fill("Park {{step}}");
  await showInputs.click();
  const expected = "Walk Park {{step}} / Park {{step}}";
  assert.equal(
    await settings.locator(".pq-window[open] main textarea").inputValue(),
    expected,
  );
  assert.equal(starts, 1);
  await settings.getByText("고급 실행 시작 · 1턴", { exact: true }).click();
  await settings
    .locator(".pq-run")
    .getByText(/1\/1 · 완료/)
    .waitFor({ timeout: 20000 });
  assert.equal(starts, 2);
  assert.deepEqual(
    lastStart.items.map((x) => x.text),
    [expected],
  );
  mark("inputs");
  // The first turn remains owned by DSH while the client is reloaded.
  await field.fill("Test");
  await settings
    .getByRole("option", { name: /^Test\s/ })
    .first()
    .click();
  const optIn = settings.getByLabel(/세션을 다시 열면 정상 완료/);
  const away = settings.getByLabel(/이번 실행만 · 창을 닫아도 계속/);
  assert.equal(await away.isChecked(), false);
  assert.equal(await optIn.isChecked(), false);
  await optIn.check();
  assert.equal(await away.isChecked(), false);
  await settings.getByText("고급 실행 시작 · 3턴", { exact: true }).click();
  await settings
    .getByText(/턴 종료 대기/)
    .first()
    .waitFor();
  await settings.reload();
  await settings
    .locator('[title="Prompt Queue"]')
    .filter({ hasText: "PQ 3/3" })
    .first()
    .waitFor({ timeout: 45000 });
  await settings.locator('[title="Prompt Queue"]').first().click();
  await settings.locator(".pq-mode button").last().click();
  await settings
    .locator(".pq-run")
    .getByText(/3\/3 · 완료/)
    .waitFor();
  assert.equal(await optIn.isChecked(), false);
  console.log("Verified opt-in automatic continuation across reload");
  // Hold a real run at review while adding the same saved sequence repeatedly.
  await field.fill("Test");
  await settings
    .getByRole("option", { name: /^Test\s/ })
    .first()
    .click();
  await settings
    .locator(".pq-quick + footer")
    .getByText("미리보기", { exact: true })
    .click();
  await settings.getByLabel("1턴 후 검토").check();
  const share = settings.getByLabel(/같은 프로필의 다른 화면에서도 검토/);
  assert.equal(await share.isChecked(), false);
  await share.check();
  await away.check();
  assert.equal(await optIn.isChecked(), false);
  await settings.getByText("고급 실행 시작 · 3턴", { exact: true }).click();
  await settings
    .getByText("검토 대기", { exact: true })
    .waitFor({ timeout: 45000 });
  const observer = await context.newPage();
  await observer.goto(settings.url());
  await observer
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await observer
    .getByText("승인 후 계속", { exact: true })
    .waitFor({ timeout: 15000 });
  assert.equal(
    await observer.locator(".pq-current p").innerText(),
    await settings.locator(".pq-current p").innerText(),
  );
  const runningAway = settings.getByLabel(/창을 닫아도 계속 · 해제하면/);
  assert.equal(await runningAway.isChecked(), true);
  await runningAway.click();
  await runningAway.waitFor({ state: "detached" });
  assert.equal(
    await settings.getByText("검토 대기", { exact: true }).isVisible(),
    true,
  );
  await settings
    .getByRole("button", { name: "대기열에 추가", exact: true })
    .click();
  const append = settings.locator(".pq-append[open]");
  // The row merge test expanded major-full. The other sequence is still 21.
  await append.locator("select").selectOption("minor-full");
  const add = append.getByRole("button", { name: "21턴 추가", exact: true });
  for (let i = 0; i < 4; i++) {
    await add.click();
    await append
      .getByText(i + 1 + "회 추가했습니다.", { exact: true })
      .waitFor();
  }
  assert.ok(await add.isDisabled());
  await append.getByText("대기 86턴 · 추가 가능 14턴").waitFor();
  await append.getByRole("button", { name: "닫기", exact: true }).click();
  assert.equal(await settings.locator(".pq-batch").count(), 4);
  assert.equal(await settings.locator(".pq-pending article").count(), 86);
  await observer.locator(".pq-pending article").nth(85).waitFor();
  writeFileSync(env.PQ_SECOND_AGENT + ".request", "1");
  for (let n = 0; n < 150 && !existsSync(env.PQ_SECOND_AGENT); n++)
    await sleep(100);
  const extra = readFileSync(env.PQ_SECOND_AGENT, "utf8");
  const ready = await settings.evaluate(async (session) => {
    const start = await fetch("./prompt-queue/v2/commands", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Prompt-Queue": "2" },
      body: JSON.stringify({
        operation: "command",
        session,
        action: "start",
        clientId: "extra",
        sync: true,
        commandId: crypto.randomUUID(),
        created: Date.now(),
        expectedRevision: 0,
        runId: null,
        payload: {
          sharedReview: true,
          plan: {
            name: "Other chat",
            items: [{ text: "Test", review: true }, { text: "Later" }],
          },
        },
      }),
    });
    return start.status;
  }, extra);
  assert.equal(ready, 200);
  await settings
    .getByRole("button", { name: "대기열에 추가", exact: true })
    .click();
  const preset = await append.locator("select").inputValue();
  await append.locator("select").selectOption("minor-full");
  async function chooseBoth() {
    await append.getByRole("button", { name: "여러 대화에 예약" }).click();
    const boxes = append.locator(".pq-target input");
    await boxes.nth(1).waitFor({ timeout: 10000 });
    assert.equal(await boxes.count(), 2);
    assert.equal(await boxes.first().isChecked(), false);
    await boxes.first().check();
    await boxes.last().check();
    await append.getByRole("button", { name: "미리보기", exact: true }).click();
    await append.getByText("2개 대화에 예약", { exact: true }).waitFor();
  }
  await chooseBoth();
  assert.ok(
    await append.getByText("2개 대화에 예약", { exact: true }).isDisabled(),
  );
  await append.getByText("취소", { exact: true }).click();
  await append.locator("select").selectOption(preset);
  await chooseBoth();
  await append.getByText("2개 대화에 예약", { exact: true }).click();
  await append
    .getByText(/선택한 대화 2개에 각각 3턴을 예약했습니다/)
    .waitFor({ timeout: 10000 });
  await append.getByText("직접 확인 후 닫기", { exact: true }).click();
  await append.getByRole("button", { name: "닫기", exact: true }).click();
  await observer.locator(".pq-pending article").nth(88).waitFor();
  console.log(
    "Verified all-or-nothing multi-chat reservations on two real DSH agents",
  );
  await settings.getByText("남은 전송 중단", { exact: true }).click();
  await settings.locator(".pq-run[data-live=false]").waitFor();
  await observer.locator(".pq-run[data-live=false]").waitFor();
  console.log(
    "Verified shared review, pending updates and terminal state across two screens",
  );
  // Start on B and close it at the gate. A must see the same pending message.
  await observer.reload();
  await observer
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  await observer.locator(".pq-mode button").last().click();
  await observer.locator(".pq-quick input").fill("Test");
  await observer
    .getByRole("option", { name: /^Test\s/ })
    .first()
    .click();
  await observer
    .locator(".pq-quick + footer")
    .getByText("미리보기", { exact: true })
    .click();
  await observer.getByLabel("1턴 후 검토").check();
  await observer.getByLabel(/같은 프로필의 다른 화면에서도 검토/).check();
  await observer.getByText("고급 실행 시작 · 3턴", { exact: true }).click();
  await observer
    .getByText("승인 후 계속", { exact: true })
    .waitFor({ timeout: 45000 });
  const nextPrompt = await observer.locator(".pq-current p").innerText();
  await observer.close();
  const approve = settings.getByText("승인 후 계속", { exact: true });
  await approve.waitFor({ timeout: 20000 });
  assert.equal(await settings.locator(".pq-current p").innerText(), nextPrompt);
  await approve.click();
  await settings
    .locator(".pq-run")
    .getByText(/3\/3 · 완료/)
    .waitFor({ timeout: 45000 });
  console.log("Verified shared approval after closing the original screen");
  await settings
    .getByRole("button", { name: "실행 요약", exact: true })
    .click();
  await settings.getByLabel("실행 요약 보관").click();
  await settings.locator(".pq-history input:checked:enabled").waitFor();
  await settings.getByText("요약 닫기", { exact: true }).click();
  const seeded = await page.evaluate(async (session) => {
    const clientId = crypto.randomUUID();
    const post = (action, fields = {}) =>
      fetch("./prompt-queue/v2/commands", {
        method: "POST",
        headers: { "X-Prompt-Queue": "2", "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "command",
          session,
          action,
          clientId,
          ...fields,
        }),
      });
    const { revision, runId } = await (await post("status")).json();
    if (runId) throw Error("Overlapping run");
    const response = await post("start", {
      commandId: crypto.randomUUID(),
      created: Date.now(),
      expectedRevision: revision,
      runId,
      payload: {
        plan: {
          name: "Handoff",
          items: ["First", "Native remaining A", "Native remaining B"].map(
            (text) => ({ text }),
          ),
        },
      },
    });
    if (!response.ok) return response.status;
    for (let i = 0; i < 100; i++) {
      const { run } = await (await post("status")).json();
      if (run?.completed === 1 && run.pending.length === 2)
        return (await post("detach")).status;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw Error("No confirmed first turn");
  }, batch.session);
  assert.equal(seeded, 200);
  await page.reload();
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  let handoffs = 0,
    receiptChecks = 0;
  await page.route("**/prompt-queue/v2/commands", async (route) => {
    const req = route.request();
    const data = req.method() === "POST" ? req.postDataJSON() : {};
    if (data.operation === "command" && data.action === "transfer") {
      handoffs++;
      const actual = await route.fetch();
      assert.equal(actual.status(), 200);
      return route.abort("failed");
    }
    if (data.operation === "native" && data.action === "status" && data.batchId)
      receiptChecks++;
    return route.continue();
  });
  await page
    .locator(".pq-restore")
    .getByText(/남은 2턴을 기본 큐로 전환|Move 2 remaining turns/)
    .click();
  await page
    .locator(".pq-run")
    .getByText(/기본 큐에 2턴을 등록했습니다|Added 2 turns to the native queue/)
    .waitFor();
  await page
    .locator('.pq-mode button[aria-pressed="true"]')
    .filter({ hasText: /기본 큐|Native queue/ })
    .waitFor();
  assert.match(
    await page.locator(".pq-run").innerText(),
    /(완료|Completed) 1 · (전환|Transferred) 2/,
  );
  assert.equal(handoffs, 1);
  assert.equal(receiptChecks, 1);
  await page
    .getByRole("button", { name: /^(실행 요약|Run summaries)$/ })
    .first()
    .click();
  const summary = page.locator(".pq-history .pq-log-row").first();
  await summary.waitFor();
  for (let i = 0; i < 30 && !(await summary.innerText()).includes("3/3"); i++) {
    await page.waitForTimeout(500);
    await page.locator(".pq-history-actions button").click();
  }
  assert.match(await summary.innerText(), /3\/3.*(전환|Transferred) 2/);
  console.log("Verified linked native completion after handoff");
  console.log(
    "Transferred remaining turns to native queue and recovered lost receipt",
  );
  await settings.close();
  const plugins = await context.newPage();
  await plugins.goto(url);
  await plugins
    .getByText("Plugins", { exact: true })
    .first()
    .click({ timeout: 20000 });
  await plugins
    .getByText(/^(Installed plugins|Manage and configure your plugins)$/)
    .first()
    .waitFor();
  await plugins
    .getByText("Prompt Queue", { exact: true })
    .filter({ visible: true })
    .waitFor();
  console.log("Verified Prompt Queue title in Installed plugins");
  console.log(
    "DSH web: verified concurrent draft comparison, merge, rejected admission and in-panel recovery, conditional stop after two turns, 21-turn preview, JSON transfer, composition, variables, recovery, review, insertion, ordering, edit, skip, resume, stop and current turn cancellation",
  );
} finally {
  await browser?.close();
  if (server) {
    server.kill();
    server.stdout.destroy();
    server.stderr.destroy();
    if (server.exitCode === null && server.signalCode === null)
      await new Promise((resolve) => server.once("exit", resolve));
  }
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 500,
  });
}

async function checkLegacy(page, profile) {
  const dir = join(profile, "prompt-queue");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "presets.json");
  const rows = [
    { text: "Plan a walk.\nChoose a park.", repeat: 2 },
    { text: "Write an invitation.", repeat: 1 },
  ];
  const raw = JSON.stringify({
    revision: "legacy",
    list: [{ name: "Walk", rows }],
  });
  writeFileSync(file, raw, { flag: "wx" });
  const doc = await page.evaluate(async () => {
    const res = await fetch("./prompt-queue/presets", {
      headers: { "X-Prompt-Queue": "1" },
    });
    if (!res.ok) throw Error("Legacy read: " + res.status);
    return res.json();
  });
  assert.equal(doc.schema, 2);
  assert.equal(doc.revision, "legacy");
  const list = doc.list.find((item) => item.name === "Walk");
  assert.deepEqual(
    list.rows.map(({ ref, repeat }) => ({
      text: doc.library.find((x) => x.id === ref).text,
      repeat,
    })),
    rows,
  );
  assert.equal(readFileSync(file, "utf8"), raw);
  unlinkSync(file);
}

async function checkNavigation(context, url) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  // A session with no saved presets starts in the manager. Creating its first
  // draft must leave the editable fields open, even though it now has an ID.
  const empty = { schema: 2, revision: "empty", list: [], combos: [], library: [] };
  const emptyProfile = (route) => route.fulfill({ json: empty });
  await page.route("**/prompt-queue/presets", emptyProfile);
  for (const [label, field] of [
    ["＋ 새 목록", ".pq-inspect textarea"],
    ["＋ 새 조합", ".pq-attach"],
  ]) {
    await page.goto(url);
    await page.locator('[title="Prompt Queue"]').first().click({ timeout: 20000 });
    const editor = page.locator(".pq-window[open]");
    await editor.locator(".pq-language").selectOption("ko");
    await editor.getByText(label, { exact: true }).click();
    await editor.locator(field).waitFor();
    assert.equal(await editor.locator(".pq-quick").count(), 0);
  }
  await page.unroute("**/prompt-queue/presets", emptyProfile);
  const titles = ["Park", "Library", "Museum"].map(
    (place) => "Weekend walk · ".repeat(6) + place,
  );
  const doc = {
    schema: 2,
    revision: "navigation",
    combos: [],
    library: titles.map((title, i) => ({
      id: "s" + i,
      title,
      text: "Write an invitation for ".repeat(5) + title,
    })),
    list: [
      {
        id: "walk",
        name: "Walk",
        rows: titles.map((_, i) => ({
          rowId: "r" + i,
          ref: "s" + i,
          repeat: 1,
        })),
        gates: [
          { rowId: "r1", name: "Check" },
          { rowId: "r2", name: "Only if followed" },
        ],
      },
    ],
  };
  await page.route("**/prompt-queue/presets", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: doc })
      : route.continue(),
  );
  await page.goto(url);
  await page
    .locator('[title="Prompt Queue"]')
    .first()
    .click({ timeout: 20000 });
  const panel = page.locator(".pq-window[open]");
  const steps = panel.locator(".pq-step");
  await panel.locator(".pq-summary").waitFor();
  async function checkFit() {
    assert.ok(
      await panel.evaluate((node) => {
        const buttons = [...node.querySelectorAll("footer button")].map((b) =>
          b.getBoundingClientRect(),
        );
        return (
          node.scrollWidth <= node.clientWidth + 1 &&
          buttons.every((a, i) =>
            buttons
              .slice(i + 1)
              .every(
                (b) =>
                  a.right <= b.left ||
                  b.right <= a.left ||
                  a.bottom <= b.top ||
                  b.bottom <= a.top,
              ),
          )
        );
      }),
    );
  }
  for (const code of ["en", "zh-Hans", "es", "fr", "hi", "ko"]) {
    await panel.locator(".pq-language").selectOption(code);
    const summary = panel.locator(".pq-summary");
    await summary.waitFor();
    assert.ok((await summary.innerText()).includes(titles[0]));
    assert.match(await summary.innerText(), /3/);
    await summary.locator(".pq-admission").waitFor();
    for (const width of [360, 560, 870]) {
      await panel.evaluate((node, w) => (node.style.width = w + "px"), width);
      await checkFit();
      const sequence = summary.locator(".pq-order");
      assert.equal(await sequence.locator("li:visible").count(), 3);
      assert.equal(await sequence.locator("li").last().locator("strong").count(), 0);
      assert.equal(await sequence.locator('li[data-review="true"]').count(), 1);
      assert.ok(
        await sequence.locator("li").nth(1).locator("strong").isVisible(),
      );
      assert.ok(
        await sequence.evaluate(
          (node) =>
            node.clientHeight > 0 && node.scrollWidth <= node.clientWidth + 1,
        ),
      );
      await panel.locator(".pq-mode-choice button").last().click();
      assert.equal(await panel.locator(".pq-options input:visible").count(), 3);
      await checkFit();
      await panel.locator(".pq-mode-choice button").first().click();
    }
    await panel.locator(".pq-actions .pq-link").click();
    await steps.first().waitFor();
    for (const width of [360, 560, 870]) {
      await panel.evaluate((node, w) => (node.style.width = w + "px"), width);
      await page.keyboard.press("Tab");
      await steps.first().focus();
      for (let i = 0; i < 3; i++) {
        if (i) await page.keyboard.press("Tab");
        const caption = steps.nth(i).locator(".pq-caption");
        await caption.locator("em").waitFor();
        assert.equal(await panel.locator(".pq-caption em").count(), 1);
        assert.ok((await caption.textContent()).startsWith(titles[i]));
        assert.ok(
          await caption.evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
        );
      }
      await checkFit();
    }
    await page.keyboard.press("Enter");
    await panel.locator(".pq-inspect textarea").waitFor();
    assert.equal(await steps.nth(2).getAttribute("aria-pressed"), "true");
    await checkFit();
  }
  let failLookup = false;
  const actions = [];
  await page.route("**/prompt-queue/v2/commands", (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.fallback();
    const body = req.postDataJSON();
    if (body.operation !== "native") return route.fallback();
    actions.push(body.action);
    return failLookup
      ? route.fulfill({ status: 503 })
      : route.fulfill({
          json: { batchId: "private-batch", status: "unknown" },
        });
  });
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.pqCopied = text;
        },
      },
    }),
  );
  for (const code of ["en", "zh-Hans", "es", "fr", "hi", "ko"]) {
    failLookup = false;
    await panel.locator(".pq-language").selectOption(code);
    const diagnostic = panel.locator(".pq-mode .pq-diagnostic button");
    await diagnostic.waitFor();
    await panel.locator(".pq-quick").waitFor();
    failLookup = true;
    const lookup = panel.locator(".pq-mode > div:last-child button").first();
    await lookup.click();
    await panel.locator(".pq-mode [role=alert]").nth(1).waitFor();
    await diagnostic.click();
    assert.deepEqual(await page.evaluate(() => JSON.parse(window.pqCopied)), {
      version: JSON.parse(readFileSync("package.json")).version,
      mode: "native",
      step: 1,
      reason: "host",
    });
    for (const width of [360, 560, 870]) {
      await panel.evaluate((node, w) => (node.style.width = w + "px"), width);
      await checkFit();
      assert.ok(await lookup.isVisible());
      assert.ok(await diagnostic.isVisible());
    }
  }
  assert.deepEqual(actions, Array(12).fill("status"));
  console.log(
    "Verified failed receipt lookups, private diagnostics and no replays in six languages",
  );
  await page.close();
  console.log(
    "Verified step focus and quick summary in six languages at 360/560/870px",
  );
}

async function openSettings(context, url) {
  const tab = await context.newPage();
  await tab.goto(url);
  await tab.getByLabel("Account menu", { exact: true }).first().click();
  for (const label of ["Settings", "Prompt Queue"])
    await tab
      .getByText(label, { exact: true })
      .filter({ visible: true })
      .first()
      .click();
  await tab.locator(".pq-settings .pq-step").first().waitFor();
  return tab;
}

async function checkRowMerge(settings, context, url) {
  const other = await openSettings(context, url);
  const a = settings.locator(".pq-settings"),
    b = other.locator(".pq-settings");
  const click = (root, text) => root.getByText(text, { exact: true }).click();
  async function edit(root, index, value) {
    await root.locator(".pq-step").nth(index).click();
    await root.locator(".pq-inspect input[type=number]").fill(value);
  }
  async function saveOther() {
    await click(b, "저장");
    await b.getByText("DSH 프로필에 저장했습니다.", { exact: true }).waitFor();
  }
  for (const root of [a, b]) await click(root, "독서 모임 안내");
  await edit(a, 0, "2");
  await edit(b, 1, "3");
  await saveOther();
  await click(a, "저장");
  const combined = a.locator(".pq-combined");
  await combined
    .getByText("내 초안 1행 · 최신 저장본 2행", { exact: true })
    .waitFor();
  await combined.getByText("병합 결과 미리보기", { exact: true }).waitFor();
  assert.match(
    await combined.locator("pre").innerText(),
    /1번 × 2[\s\S]*2번 × 3/,
  );
  await click(a, "내 초안");
  assert.equal(
    await combined.locator("button").getAttribute("aria-pressed"),
    "false",
  );
  await click(combined, "두 창의 행 합치기");
  // Another write between reviewing the candidate and saving it.
  await edit(b, 2, "4");
  await saveOther();
  await click(a, "병합 저장");
  await combined
    .getByText("내 초안 1행 · 최신 저장본 3행", { exact: true })
    .waitFor();
  await combined.getByText("병합 결과 미리보기", { exact: true }).waitFor();
  assert.match(
    await combined.locator("pre").innerText(),
    /1번 × 2[\s\S]*2번 × 3[\s\S]*3번 × 4/,
  );
  await click(a, "병합 저장");
  await a.getByText("DSH 프로필에 저장했습니다.", { exact: true }).waitFor();
  assert.deepEqual(await a.locator(".pq-step small").allTextContents(), [
    "× 2",
    "× 3",
    "× 4",
    "× 1",
    "× 1",
    "× 1",
  ]);
  await other.close();
  console.log("Verified independent row merge and third-writer recheck");
}
