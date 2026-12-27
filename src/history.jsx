import { Notes } from "./notes.jsx";
import { currentLanguage, t } from "./i18n.js";
import { useState, useRef } from "react";
import { compareRuns } from "./comparison.js";
const labels = {
  queued: "등록",
  taken: "인수",
  interrupted: "중단",
  unknown: "확인 불가",
  finished: "정상 종료",
  stopped: "수동 중단",
  cancelled: "취소",
  discarded: "복구 폐기",
  error: "오류",
  done: "턴 정상 종료",
  none: "턴 정상 종료 · 모델 미발견 보고",
  found: "턴 정상 종료 · 모델 발견 보고",
  invalid: "턴 정상 종료 · 결과 형식 오류",
  confirmed: "사용자 완료 확인",
  skip: "사용자 생략",
  auto: "자동 생략",
  pending: "미완료",
};
function outcome(item) {
  const mode =
    item.mode === "transfer"
      ? t("전환")
      : item.mode === "native"
        ? t("기본 큐")
        : t("고급 실행");
  return (
    (item.legacy ? t("0.x 기록 · 읽기 전용") + " · " : "") +
    mode +
    " · " +
    (item.recovered ? t("복구 · ") : "") +
    (item.mode && item.end === "finished"
      ? t("완료 확인")
      : t(labels[item.end]))
  );
}
function Comparison({ items, pair, setPair }) {
  const result = compareRuns(items, ...pair);
  const fmt = (n) => n.toLocaleString(currentLanguage());
  const delta = (n) => (n > 0 ? "+" : "") + fmt(n);
  const metrics = [
    ["total", t("전체 단계")],
    ["completed", t("완료")],
    ...(result?.diff.transferred != null ? [["transferred", t("전환")]] : []),
    ["manual", t("사용자 생략")],
    ["auto", t("자동 생략")],
    ["unfinished", t("미완료")],
    ...(result?.a.mode || result?.b.mode ? [] : [["ms", t("경과 시간 (ms)")]]),
  ];
  return (
    <section className="pq-run-compare">
      <div className="pq-run-compare-head">
        <strong>{t("실행 비교")}</strong>
        <button
          disabled={!pair.some(Boolean)}
          onClick={() => setPair(["", ""])}
        >
          {t("비교 해제")}
        </button>
      </div>
      <small>
        {t(
          "두 기록을 선택하세요. 같은 작업인지 확인할 수 없으며 경과 시간에는 대기와 검토가 포함될 수 있습니다.",
        )}
      </small>
      {pair.map((value, k) => (
        <label key={k}>
          {k ? "B" : "A"}
          <select
            value={value}
            onChange={(e) =>
              setPair(pair.map((v, j) => (j === k ? e.target.value : v)))
            }
          >
            <option value="">{t("요약 선택")}</option>
            {items.map((item, i) => (
              <option key={i} disabled={String(i) === pair[1 - k]} value={i}>
                #{i + 1} · {outcome(item)} · {item.completed}/{item.total} ·{" "}
                {item.mode === "native" ? "—" : fmt(item.ms) + "ms"}
              </option>
            ))}
          </select>
        </label>
      ))}
      {result && (
        <>
          <table className="pq-totals" aria-label={t("실행 비교")}>
            <thead>
              <tr>
                <th scope="col" aria-label={t("실행 비교")} />
                <th scope="col">A</th>
                <th scope="col">B</th>
                <th scope="col">B − A</th>
              </tr>
            </thead>
            <tbody>
              {metrics.map(([field, label]) => (
                <tr key={field}>
                  <th scope="row">{label}</th>
                  <td>{fmt(result.a[field] ?? 0)}</td>
                  <td>{fmt(result.b[field] ?? 0)}</td>
                  <td data-changed={!!result.diff[field]}>
                    {delta(result.diff[field])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.steps ? (
            <table className="pq-step-comparison">
              <caption>{t("단계별 비교")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("단계")}</th>
                  <th scope="col">A</th>
                  <th scope="col">B</th>
                  <th scope="col">B − A</th>
                </tr>
              </thead>
              <tbody>
                {result.steps.map(({ a, b }, i) => (
                  <tr key={i}>
                    <th scope="row">{i + 1}</th>
                    <td>
                      <span className="pq-step-cell">
                        <span>{t(labels[a.kind])}</span>
                        <small>{result.a.mode ? "—" : fmt(a.ms) + "ms"}</small>
                      </span>
                    </td>
                    <td>
                      <span className="pq-step-cell">
                        <span>{t(labels[b.kind])}</span>
                        <small>{result.b.mode ? "—" : fmt(b.ms) + "ms"}</small>
                      </span>
                    </td>
                    <td>
                      {result.a.mode || result.b.mode
                        ? "—"
                        : delta(b.ms - a.ms) + "ms"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <small>{t("단계 수가 달라 총계만 표시합니다.")}</small>
          )}
        </>
      )}
    </section>
  );
}
export function History({ storage }) {
  const [selected, select] = useState(0);
  const [pair, setPair] = useState(["", ""]);
  const dialog = useRef(null);
  const [data, setData] = useState(null),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  async function load(action) {
    setBusy(true);
    fail("");
    try {
      const snapshot = await storage({ operation: "history", action });
      setPair(["", ""]);
      select(0);
      setData(snapshot);
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        disabled={busy}
        onClick={() => {
          dialog.current.showModal();
          setData(null);
          load("list");
        }}
      >
        {t("실행 요약")}
      </button>
      <dialog
        ref={dialog}
        className="pq-picker pq-history"
        aria-label={t("실행 요약")}
        onCancel={(e) => e.stopPropagation()}
      >
        <div className="pq-history-header">
          <strong>{t("실행 요약")}</strong>
          <button onClick={() => dialog.current.close()}>
            {t("요약 닫기")}
          </button>
        </div>
        <Notes>
          {t(
            "이 프로필에서 설정 후 시작한 최근 20회만 보관합니다. 대기 시간을 포함하며 본문, 응답, 경로, 토큰은 기록하지 않습니다. 미발견은 모델의 보고입니다.",
          )}
        </Notes>
        <small>{t("최신순 · 단계 번호는 처음 등록된 순서입니다.")}</small>
        {data?.items.some((item) => item.mode) && (
          <small>
            {t(
              "기본 큐는 새로고침 시 종료 기록을 확인합니다. 시간은 고급 실행 구간만 측정합니다.",
            )}
          </small>
        )}
        {error && <p role="alert">{error}</p>}
        {data && (
          <>
            <div className="pq-history-actions">
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={data.enabled}
                  onChange={(e) => {
                    if (
                      !e.target.checked &&
                      !confirm(
                        t(
                          "보관을 끄고 저장된 요약과 진행 중인 요약을 모두 삭제할까요?",
                        ),
                      )
                    )
                      return;
                    load(e.target.checked ? "enable" : "disable");
                  }}
                />
                {t("실행 요약 보관")}
              </label>
              <button disabled={busy} onClick={() => load("list")}>
                {t("요약 새로고침")}
              </button>
            </div>
            {!data.items.length && <p>{t("저장된 요약이 없습니다.")}</p>}
            {data.items.length > 0 && (
              <div className="pq-log">
                <nav aria-label={t("실행 요약")}>
                  {data.items.map((item, i) => (
                    <button
                      type="button"
                      className="pq-log-row"
                      key={i}
                      aria-pressed={selected === i}
                      onClick={() => select(i)}
                    >
                      <span>
                        <strong>
                          #{i + 1} · {outcome(item)} {t("· 완료")}{" "}
                          {item.completed}/{item.total}
                        </strong>
                        {item.transferred > 0 && (
                          <>
                            {" "}
                            · {t("전환")} {item.transferred}
                          </>
                        )}{" "}
                        <progress
                          aria-label={t("완료")}
                          max={Math.max(item.total, 1)}
                          value={item.completed}
                        />
                        <span className="pq-log-counts">
                          <span>
                            {t("· 사용자 생략")} {item.manual}
                          </span>{" "}
                          <span>
                            {t("· 자동 생략")} {item.auto}
                          </span>{" "}
                          <span>
                            {t("· 미완료")} {item.unfinished}
                          </span>
                        </span>
                      </span>
                      {item.mode !== "native" && (
                        <small>
                          {item.ms.toLocaleString(currentLanguage())}ms
                        </small>
                      )}
                    </button>
                  ))}
                </nav>
                <section key={selected}>
                  <strong>
                    #{selected + 1} · {t("단계")} · {data.items[selected].total}
                  </strong>
                  <ol>
                    {data.items[selected].steps.map(({ kind, ms }, j) => (
                      <li key={j} className="pq-history-step" data-kind={kind}>
                        <span className="pq-index">{j + 1}</span>
                        <span>{t(labels[kind])}</span>
                        <span className="pq-history-step-ms">
                          {data.items[selected].mode && !ms
                            ? "—"
                            : ms.toLocaleString(currentLanguage()) + "ms"}
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>
              </div>
            )}
            {data.items.length >= 2 && (
              <Comparison items={data.items} pair={pair} setPair={setPair} />
            )}
          </>
        )}
      </dialog>
    </>
  );
}
