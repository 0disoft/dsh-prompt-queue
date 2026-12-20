import { describeGates } from "./review-targets.js";
import { useState } from "react";
import { merge, copyDraft } from "./merge.js";
const labels = { library: "원문", list: "목록", combos: "조합" };

function describe(value, doc) {
  if (!value) return "없음 또는 삭제됨";
  if (value.text !== undefined) return value.title + "\n" + value.text;
  const heading = value.name + "\n" + describeGates(value, doc.list);
  if (value.parts)
    return (
      heading +
      "\n" +
      value.parts
        .map((id) => doc.list.find((p) => p.id === id)?.name ?? id)
        .join(" → ")
    );
  return (
    heading +
    "\n" +
    value.rows
      .map((row, i) => {
        const source = doc.library.find((x) => x.id === row.ref);
        const options = [
          row.enabled === false ? "사용 안 함" : "",
          row.variables ? "변수" : "",
          row.earlyStop ? "조건부 종료" : "",
        ].filter(Boolean);
        return (
          [
            i + 1 + "번 × " + row.repeat,
            ...options,
            source ? "원문 " + source.title : "직접 입력",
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
  const count = changes.filter((c) => !c.side).length;
  let merged, invalid;
  try {
    merged = merge(diff, choices);
  } catch (e) {
    invalid = e.message;
  }
  const [problem, report] = useState("");
  function copy() {
    if (
      !confirm(
        "최신 저장본을 유지하고 내 초안의 원문·목록·조합 전체를 별도 사본으로 추가할까요?",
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
        <strong>저장 충돌 검토</strong>
        <p>
          다른 창의 최신 저장본과 비교했습니다. 차이 {changes.length}건 · 직접
          선택 {count}건
        </p>
        <p>
          한쪽만 바뀐 항목은 변경된 쪽을 미리 선택합니다. 같은 항목을 양쪽에서
          수정했다면 유지할 내용을 선택하세요.
        </p>
        {changes.map((c) => {
          const choice = choices[c.key] ?? c.side;
          const value = c.mine ?? c.theirs;
          return (
            <section key={c.key}>
              <b>
                {labels[c.kind]} · {value.title ?? value.name}{" "}
                {c.side ? "" : " · 충돌"}
              </b>
              <div className="pq-compare">
                {["mine", "theirs"].map((side) => (
                  <div key={side}>
                    <button
                      disabled={busy}
                      aria-pressed={choice === side}
                      onClick={() => {
                        report("");
                        choose({ ...choices, [c.key]: side });
                      }}
                    >
                      {choice === side ? "✓ " : ""}
                      {side === "mine" ? "내 초안" : "최신 저장본"}
                      {c[side] ? "" : " · 삭제"}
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
        <small role="status">
          {error ||
            problem ||
            invalid ||
            "선택한 내용으로 저장합니다. 최신 저장본이 바뀌면 다시 비교합니다."}
        </small>
        <div>
          <button disabled={busy} onClick={cancel}>
            초안으로 돌아가기
          </button>
          <button disabled={busy} onClick={copy}>
            내 초안 전체 사본 저장
          </button>
          <button
            className="start"
            disabled={busy || !merged}
            onClick={() => submit(merged)}
          >
            병합 저장
          </button>
        </div>
      </footer>
    </>
  );
}
