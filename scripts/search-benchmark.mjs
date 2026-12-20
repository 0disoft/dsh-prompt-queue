import assert from "node:assert/strict";
import { validate } from "../src/library.js";

export async function measureSearch(context, url) {
  const library = Array.from({ length: 2000 }, (_, i) => ({
    id: "s" + i,
    title: "원문 " + i,
    text: "본문 " + i,
  }));
  const list = Array.from({ length: 499 }, (_, i) => ({
    id: "p" + i,
    name: "작업 " + i,
    rows: Array.from({ length: i ? 1 : 100 }, (_, j) => ({
      rowId: "r" + j,
      ref: "s" + (i === 498 ? 1999 : i + j),
      repeat: 1,
    })),
  }));
  const doc = {
    schema: 2,
    revision: "benchmark",
    library,
    list,
    combos: [{ id: "combo", name: "연결", parts: ["p498"], partIds: ["a"] }],
  };
  validate(doc);
  const bytes = Buffer.byteLength(JSON.stringify(doc));
  assert.ok(bytes <= 2 * 1024 * 1024);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(e.message));
  page.setDefaultTimeout(10000);
  try {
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
    const root = page.locator(".pq-window[open]");
    await root.locator(".pq-actions .pq-link").click();
    await root.locator(".pq-step").nth(99).click();
    await root.getByLabel("100번 프롬프트", { exact: true }).waitFor();
    await root.locator(".pq-step").first().click();
    assert.equal(await root.locator(".pq-inspect option").count(), 0);
    const trigger = root.getByLabel("1번 원문", { exact: true });
    await trigger.click();
    const input = root.getByLabel("원문 제목 검색", { exact: true });
    await input.waitFor();
    assert.equal(await root.locator("[role=option]").count(), 20);
    await input.dispatchEvent("compositionstart");
    await input.fill("원문 199");
    await input.press("Enter");
    assert.equal(await root.locator("[role=option]").count(), 20);
    await input.dispatchEvent("compositionend", { data: "원문 199" });
    await root.getByText("원문 선택 · 11개", { exact: true }).waitFor();
    await input.press("ArrowDown");
    await input.press("Enter");
    await page.waitForFunction(() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement)
        active = active.shadowRoot.activeElement;
      return active?.getAttribute("aria-label") === "1번 원문";
    });
    assert.equal(
      await root.getByLabel("1번 프롬프트", { exact: true }).inputValue(),
      "본문 1990",
    );
    await trigger.click();
    const pickerTime = await root.evaluate(async (root) => {
      const field = root.querySelector("[role=combobox]");
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set;
      const frame = () =>
        new Promise((resolve) => requestAnimationFrame(resolve));
      const times = [];
      for (let i = 0; i < 24; i++) {
        await frame();
        const start = performance.now();
        const term = i % 2 ? "원문 1999" : "원문 1000";
        set.call(field, term);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        await frame();
        const matches = root.querySelectorAll("[role=option]");
        if (matches.length !== 1 || !matches[0].textContent.includes(term))
          throw Error("wrong picker results");
        matches[0].getBoundingClientRect();
        if (i >= 4) times.push(performance.now() - start);
      }
      return times.sort((a, b) => a - b)[18];
    });
    console.log("Source picker p95 ms", pickerTime.toFixed(1));
    assert.ok(pickerTime <= 100);
    await input.press("Escape");
    await page.waitForFunction(() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement)
        active = active.shadowRoot.activeElement;
      return active?.getAttribute("aria-label") === "1번 원문";
    });
    await root.locator(".pq-side .pq-link").first().click();
    const p95 = await root.evaluate(async (root) => {
      const frame = () =>
        new Promise((resolve) => requestAnimationFrame(resolve));
      const field = root.querySelector("input[type=search]");
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set;
      const times = [];
      for (let i = 0; i < 24; i++) {
        await frame();
        const start = performance.now();
        set.call(field, i % 2 ? "원문 1999" : "작업 497");
        field.dispatchEvent(new Event("input", { bubbles: true }));
        await frame();
        const buttons = root.querySelectorAll(".pq-results button");
        if (
          buttons.length !== (i % 2 ? 2 : 1) ||
          !buttons[0].textContent.includes(i % 2 ? "498" : "497")
        )
          throw Error("wrong search matches");
        buttons[buttons.length - 1].getBoundingClientRect();
        if (i >= 4) times.push(performance.now() - start);
      }
      return times.sort((a, b) => a - b)[18];
    });
    console.log("Search 2000/500/100 bytes", bytes, "p95 ms", p95.toFixed(1));
    assert.ok(p95 <= 100);
  } finally {
    await page.close();
  }
}
