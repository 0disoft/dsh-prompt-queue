import { t } from "./i18n.js";
import { taskLabel, nextReview } from "./progress.js";
import { useState } from "react";

export function Restore({ record, queue, id, refresh, setSaving }) {
  const [error, setError] = useState("");
  const [choice, select] = useState(null);
  const [busy, setBusy] = useState(false);
  const { state, result } = record;
  const { current, pending, name, completed, total, skipped } = state;
  async function choose(action) {
    if (
      action === "discard" &&
      !confirm(
        t(
          "이 세션의 저장된 실행을 폐기할까요? DSH에 이미 보낸 턴은 계속됩니다.",
        ),
      )
    )
      return;
    if (
      result === "unknown" &&
      action !== "discard" &&
      !confirm(t("DSH 기록을 직접 확인했나요? 이 요청은 다시 보내지 않습니다."))
    )
      return;
    select(action);
    setError("");
    setBusy(true);
    setSaving(true);
    try {
      if (action === "discard") await queue.discard(id, record);
      else await queue.admitRecovery(id, record, action);
      await refresh();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    } finally {
      setSaving(false);
    }
  }
  return (
    <main className="pq-restore">
      <strong>
        {t("저장된 실행 ·")} {name}
      </strong>
      <p>
        {t("완료")} {completed}/{total} {t("· 건너뜀")} {skipped} {t("· 대기")}{" "}
        {pending.length}
      </p>
      {state.waitingReview && (
        <p>
          {t("검토 대기 ·")} {state.waitingReview}
        </p>
      )}
      <p>{nextReview(current, pending)}</p>
      {current && (
        <details open>
          <summary>
            {t("직전 요청 ·")} {taskLabel(current)}
          </summary>
          <p style={{ whiteSpace: "pre-wrap" }}>{current.text}</p>
        </details>
      )}
      <p>
        {
          {
            owned: t(
              "다른 창에서 이 세션을 실행 중입니다. 원래 창에서 계속하세요.",
            ),
            ready: t("남은 지시를 복구한 뒤 재개를 눌러 주세요."),
            completed: t("DSH 기록에서 직전 요청의 정상 종료를 확인했습니다."),
            unknown: t(
              "기록이 불완전하거나 정상 종료를 확인하지 못했습니다. 대화와 작업 결과를 직접 확인하세요. 직전 요청은 재전송하지 않습니다.",
            ),
            busy: t(
              "DSH에 처리 중인 요청이 있습니다. 종료 후 다시 확인하세요.",
            ),
          }[result]
        }
      </p>
      <details>
        <summary>
          {t("남은 메시지")} {pending.length}
          {t("개")}
        </summary>
        <ol>
          {pending.map((row) => (
            <li key={row.key}>
              {taskLabel(row)} {row.review && row.reviewName} · {row.text}
            </li>
          ))}
        </ol>
      </details>
      <p>
        {t(
          "다른 창에서 실행 중이면 해당 창에서 계속하세요. 복구하면 이전 실행의 다음 전송이 차단됩니다.",
        )}
      </p>
      {busy && (
        <p role="status">
          {choice === "discard"
            ? t("기록 폐기 중")
            : t("세션·소유권·저장 확인 중")}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {error && (
        <p>
          {t("선택한 작업 ·")}{" "}
          {choice === "discard"
            ? t("기록 폐기")
            : choice === "skip"
              ? t("직전 요청 건너뛰기")
              : result === "unknown"
                ? t("직전 요청 완료로 처리")
                : t("실행 복구")}
        </p>
      )}
      <fieldset disabled={busy}>
        <div>
          {result !== "busy" && result !== "owned" && (
            <button className="start" onClick={() => choose("done")}>
              {result === "unknown"
                ? t("직전 요청 완료로 처리")
                : t("실행 복구")}
            </button>
          )}
          {result === "unknown" && (
            <button onClick={() => choose("skip")}>
              {t("직전 요청 건너뛰기")}
            </button>
          )}
          <button onClick={refresh}>{t("기록 다시 확인")}</button>
          {result !== "owned" && (
            <button onClick={() => choose("discard")}>{t("기록 폐기")}</button>
          )}
        </div>
      </fieldset>
    </main>
  );
}
