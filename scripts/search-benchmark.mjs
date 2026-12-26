import assert from "node:assert/strict";
import { validate } from "../src/library.js";

function fixture() {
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
  return doc;
}

export async function measureSearch(context, url) {
  const doc = fixture();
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

// Measure event dispatch through React commit and forced layout. The frame
// wait is outside the timer so display refresh does not mask small changes.
export async function measureEditing(context, url) {
  const doc = fixture();
  const long = "산책 안내문 ".repeat(4096);
  doc.list[0].rows[99] = { rowId: "r99", text: long, repeat: 1 };
  doc.library[0].text = long;
  doc.list[1].rows[0].ref = "s0";
  for (let i = 1; i < 99; i++)
    doc.library[i].text = "모임 장소 ".repeat(700) + i;
  validate(doc);
  const bytes = Buffer.byteLength(JSON.stringify(doc));
  assert.ok(bytes < 2 * 1024 * 1024);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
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
    await root.locator(".pq-quick input").waitFor();
    console.log("Editor fixture", bytes, "bytes", context.browser().version());
    async function measure(kind, selector) {
      const field = root.locator(selector);
      await field.focus();
      const samples = await field.evaluate(async (input, kind) => {
        const panel = input.closest(".pq-window");
        const frame = () =>
          new Promise((resolve) => requestAnimationFrame(resolve));
        const initial = input.value;
        const set = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(input),
          "value",
        ).set;
        function fill(value) {
          set.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        const sets = [];
        for (let round = 0; round < 3; round++) {
          const times = [];
          if (kind === "arrows") {
            fill("작업 1");
            await frame();
            fill("");
            await frame();
          }
          const n = kind === "arrows" ? 100 : 30;
          for (let i = 0; i < n + 6; i++) {
            await frame();
            const value =
              kind === "search"
                ? i % 2
                  ? "원문 1999"
                  : "작업 497"
                : initial + (i % 2 ? "B" : "A");
            const start = performance.now();
            if (kind === "arrows")
              input.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: "ArrowDown",
                  bubbles: true,
                  cancelable: true,
                }),
              );
            else fill(value);
            await Promise.resolve();
            const target =
              kind === "arrows"
                ? panel.querySelector("[aria-selected=true]")
                : kind === "search"
                  ? panel.querySelector(".pq-results button")
                  : input;
            target.getBoundingClientRect();
            const elapsed = performance.now() - start;
            if (
              kind === "arrows" &&
              target.querySelector("span").textContent !== "작업 " + (i + 1)
            )
              throw Error(
                "wrong selected entry for " +
                  (i + 1) +
                  ": " +
                  target.textContent,
              );
            if (
              kind === "search" &&
              !target.textContent.includes(i % 2 ? "498" : "497")
            )
              throw Error("stale search");
            if (kind !== "arrows" && input.value !== value)
              throw Error("stale input");
            if (i >= 6) times.push(elapsed);
          }
          sets.push(times.sort((a, b) => a - b)[Math.ceil(n * 0.95) - 1]);
        }
        return sets;
      }, kind);
      console.log(
        kind,
        "p95 ms",
        samples.map((n) => n.toFixed(2)).join(" / "),
        "median",
        [...samples].sort((a, b) => a - b)[1].toFixed(2),
      );
    }
    await measure("arrows", ".pq-quick input");
    await root.locator(".pq-quick input").fill("작업 0");
    await root.locator(".pq-actions .pq-link").click();
    await measure("search", ".pq-side input[type=search]");
    await root.locator(".pq-side input[type=search]").fill("");
    await root.locator(".pq-step").nth(99).click();
    await measure("long", ".pq-inspect textarea");
    await root.locator(".pq-step").first().click();
    await root.getByText("공유 원문 편집", { exact: true }).click();
    await measure("shared", "main textarea");
    await root.getByText("목록으로", { exact: true }).click();
    await root.getByText("미리보기", { exact: true }).click();
    const fields = root.locator("main textarea");
    await fields.nth(99).waitFor();
    assert.equal(await fields.first().inputValue(), long + "B");
    assert.equal(await fields.last().inputValue(), long + "B");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
