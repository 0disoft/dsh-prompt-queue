import { Notes } from "./notes.jsx";
import { t } from "./i18n.js";
import { describeGates } from "./review-targets.js";
import { useState } from "react";
import { merge, copyDraft } from "./merge.js";
const labels = { library: "원문", list: "목록", combos: "조합" };

function describe(value, doc) {
  if (!value) return t("없음 또는 삭제됨");
  if (value.text !== undefined) return value.title + "\n" + value.text;
  const heading =
    value.name + "\n" + describeGates(value, doc.list, doc.library);
  if (value.parts)
    return (
      heading +
      "\n" +
      value.parts
        .map((id) =>
          id.ref
            ? (doc.library.find((x) => x.id === id.ref)?.title ?? id.ref)
            : (doc.list.find((p) => p.id === id)?.name ?? id),
        )
        .join(" → ")
    );
  return (
    heading +
    "\n" +
    value.rows
      .map((row, i) => {
        const source = doc.library.find((x) => x.id === row.ref);
        const options = [
          row.enabled === false ? t("사용 안 함") : "",
          row.variables ? t("변수") : "",
          row.inputs ? t("실행 입력") : "",
          row.earlyStop ? t("조건부 종료") : "",
        ].filter(Boolean);
        return (
          [
            i + 1 + t("번 × ") + row.repeat,
            ...options,
            source ? t("원문 ") + source.title : t("직접 입력"),
          ].join(" · ") +
          "\n" +
          (source?.text ?? row.text)
        );
      })
      .join("\n\n")
  );
}

export function Conflicts({ diff, sessionId, cancel, submit, busy, error }) {
  const [choices, choose] = useState({});
  const { changes, draft, latest } = diff;
  const count = changes.filter((c) => !(choices[c.key] ?? c.side)).length;
  let merged, invalid;
  try {
    merged = merge(diff, choices, sessionId);
  } catch (e) {
    invalid = e.message;
  }
  const [problem, report] = useState("");
  function copy() {
    if (
      !confirm(
        t(
          "최신 저장본을 유지하고 내 초안의 원문·목록·조합 전체를 별도 사본으로 추가할까요?",
        ),
      )
    )
      return;
    try {
      submit(copyDraft(diff, sessionId));
    } catch (e) {
      report(e.message);
    }
  }
  return (
    <>
      <main className="pq-conflicts">
        <strong>{t("저장 충돌 검토")}</strong>
        <p>
          {t("다른 창의 최신 저장본과 비교했습니다. 차이")} {changes.length}
          {t("건 · 직접 선택")} {count}
          {t("건")}
        </p>
        <Notes>
          {t(
            "한쪽만 바뀌면 해당 내용을, 서로 다른 행의 독립적인 수정은 합친 결과를 미리 선택합니다. 내용을 확인하고 병합 저장을 누르세요.",
          )}
        </Notes>
        {changes.map((c) => {
          const choice = choices[c.key] ?? c.side;
          const value = c.mine ?? c.theirs;
          function pick(side) {
            report("");
            choose({ ...choices, [c.key]: side });
          }
          return (
            <section key={c.key}>
              <b>
                {t(labels[c.kind])} · {value.title ?? value.name}{" "}
                {c.side ? (
                  ""
                ) : (
                  <span className="pq-conflict-mark">{t(" · 충돌")}</span>
                )}
              </b>
              {c.combined && (
                <article className="pq-combined">
                  <button
                    disabled={busy}
                    aria-pressed={choice === "combined"}
                    onClick={() => pick("combined")}
                  >
                    {t("두 창의 행 합치기")}
                  </button>
                  <p>
                    {t(
                      "내 초안 {}행 · 최신 저장본 {}행",
                      c.mineRows.join(", "),
                      c.theirRows.join(", "),
                    )}
                  </p>
                  <strong>{t("병합 결과 미리보기")}</strong>
                  <pre>{describe(c.combined, latest)}</pre>
                </article>
              )}
              <div className="pq-compare">
                {["mine", "theirs"].map((side) => (
                  <div key={side}>
                    <button
                      disabled={busy}
                      aria-pressed={choice === side}
                      onClick={() => pick(side)}
                    >
                      {choice === side ? "✓ " : ""}
                      {side === "mine" ? t("내 초안") : t("최신 저장본")}
                      {c[side] ? "" : t(" · 삭제")}
                    </button>
                    <pre>
                      {describe(c[side], side === "mine" ? draft : latest)}
                    </pre>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </main>
      <footer>
        <small
          className="pq-footer-status"
          role={error || problem || invalid ? "alert" : "status"}
        >
          {error ||
            problem ||
            invalid ||
            t(
              "선택한 내용으로 저장합니다. 최신 저장본이 바뀌면 다시 비교합니다.",
            )}
        </small>
        <div className="pq-actions">
          <button disabled={busy} onClick={cancel}>
            {t("초안으로 돌아가기")}
          </button>
          <button disabled={busy} onClick={copy}>
            {t("내 초안 전체 사본 저장")}
          </button>
          <button
            className="start"
            disabled={busy || !merged}
            onClick={() => submit(merged)}
          >
            {t("병합 저장")}
          </button>
        </div>
      </footer>
    </>
  );
}
