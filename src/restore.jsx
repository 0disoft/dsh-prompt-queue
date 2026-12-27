import { Diagnostic } from "./diagnostic.jsx";
import { causeLabel, reasonCode } from "./execution.js";
import { Notes } from "./notes.jsx";
import { t } from "./i18n.js";
import { taskLabel, nextReview } from "./progress.js";
import { useState } from "react";

import { recoveryPreview } from "./state.js";
import { canTransfer, HOLD } from "./wire.js";

function evidenceLabel(code) {
  switch (code) {
    case "partial":
      return t("대화 기록이 일부만 로드됐습니다.");
    case "load":
      return t("DSH가 대화 기록을 불러오지 못했습니다.");
    case "closed":
      return t("열린 세션인지 확인할 수 없습니다.");
    case "sequence":
      return t("DSH 이벤트 순서를 확인할 수 없습니다.");
    case "conflict":
      return t("턴과 요청을 확인할 수 없습니다.");
    case "unmatched":
      return t("저장된 요청 ID와 일치하는 입력 기록이 없습니다.");
    case "unfinished":
      return t("입력은 확인됐지만 일치하는 종료 기록이 없습니다.");
    case "interrupted":
      return t("일치하는 턴이 정상 완료로 끝나지 않았습니다.");
    case "missingFinal":
      return t("조건부 반복을 판단할 최종 응답을 확인할 수 없습니다.");
    default:
      return t("직전 요청의 결과를 확인할 수 없습니다.");
  }
}

function RecoveryTarget({ state, omitted }) {
  const [next] = state.pending;
  return (
    <section className="pq-recovery-target">
      {omitted > 0 && (
        <small>
          {t("이번 복구에서 조건부 반복 {}턴을 자동 생략합니다.", omitted)}
        </small>
      )}
      {!next ? (
        <strong>{t("남은 전송 없이 종료됩니다.")}</strong>
      ) : (
        <>
          <strong>
            {state.reason === HOLD.review
              ? t("승인 후 다음 전송")
              : t("재개 후 다음 전송")}
          </strong>
          {state.reason === HOLD.review && state.waitingReview && (
            <small>
              {t("검토 대기 ·")} {state.waitingReview}
            </small>
          )}
          <small>{taskLabel(next) || t("추가 지시")}</small>
          <p className="pq-recovery-text">{next.text}</p>
          <small>{nextReview(null, state.pending)}</small>
        </>
      )}
    </section>
  );
}

export function Restore({ record, queue, id, refresh, setSaving }) {
  const [error, setError] = useState("");
  const [choice, select] = useState(null);
  const [busy, setBusy] = useState(false);
  const { state, result } = record;
  const { current, pending, name, completed, total, skipped } = state;
  const choices = recoveryPreview(record);
  const projected = choices[0]?.state;
  const code =
    record.evidence ??
    (result === "ready" && state.reason ? reasonCode(state) : result);
  const rest = projected ? projected.pending.slice(1) : pending;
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
      else if (action === "native") {
        const { done } = await queue.admitRecovery(id, record, "done");
        try {
          await queue.transfer(id);
          await done;
        } catch (e) {
          await refresh(e.message);
          return;
        }
      } else await queue.admitRecovery(id, record, action);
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
      <progress
        aria-label={t("실행")}
        value={completed + skipped}
        max={total}
      />
      <p>
        {t("완료")} {completed}/{total} {t("· 건너뜀")} {skipped} {t("· 대기")}{" "}
        {pending.length}
      </p>
      {current && (
        <article className="pq-last-request">
          <strong>
            {t("직전 요청 ·")} {taskLabel(current)}
          </strong>
          <p className="pq-recovery-text">{current.text}</p>
        </article>
      )}
      <p
        role="status"
        className={result === "unknown" ? "pq-restore-status" : undefined}
      >
        {
          {
            owned: t(
              "다른 창에서 이 세션을 실행 중입니다. 원래 창에서 계속하세요.",
            ),
            ready:
              projected?.pending.length && projected.reason !== HOLD.review
                ? t("남은 지시를 복구한 뒤 재개를 눌러 주세요.")
                : null,
            completed: t("DSH 기록에서 직전 요청의 정상 종료를 확인했습니다."),
            unknown: (
              <>
                {state.phase === "accepted" && (
                  <>{t("접수 응답이 저장돼 있습니다.")} </>
                )}
                <strong>{evidenceLabel(record.evidence)}</strong>{" "}
                {t(
                  "대화와 작업 결과를 직접 확인하세요. 직전 요청은 재전송하지 않습니다.",
                )}
              </>
            ),
            busy: t(
              "DSH에 처리 중인 요청이 있습니다. 종료 후 다시 확인하세요.",
            ),
          }[result]
        }
      </p>
      {causeLabel(code) && <p>{causeLabel(code)}</p>}
      <Diagnostic
        mode="advanced"
        code={code}
        step={Math.min(total, completed + skipped + 1)}
      />
      {projected ? (
        <RecoveryTarget
          state={projected}
          omitted={projected.autoSkipped - (state.autoSkipped ?? 0)}
        />
      ) : null}
      {result !== "owned" && (
        <Notes>
          {t(
            "다른 창에서 실행 중이면 해당 창에서 계속하세요. 복구하면 이전 실행의 다음 전송이 차단됩니다.",
          )}
        </Notes>
      )}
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
        {choices.length > 0 && <strong>{t("복구 후 예상 결과")}</strong>}
        {projected && canTransfer(projected) && (
          <button onClick={() => choose("native")}>
            {result === "unknown" && <>{t("직전 요청 완료로 처리")} · </>}
            {t("남은 {}턴을 기본 큐로 전환", projected.pending.length)}
          </button>
        )}
        {choices.map(({ decision, state: after }) => (
          <div className="pq-recovery-option" key={decision}>
            <button
              className={result === "unknown" ? undefined : "start"}
              onClick={() => choose(decision)}
            >
              {decision === "skip"
                ? t("직전 요청 건너뛰기")
                : result === "unknown"
                  ? t("직전 요청 완료로 처리")
                  : t("실행 복구")}
            </button>
            <span>
              {t("완료")} {after.completed}/{total} {t("· 건너뜀")}{" "}
              {after.skipped} {t("· 대기")} {after.pending.length}
            </span>
          </div>
        ))}
        <div className="pq-restore-actions">
          <button onClick={refresh}>{t("기록 다시 확인")}</button>
          {result !== "owned" && (
            <button className="pq-danger" onClick={() => choose("discard")}>
              {t("기록 폐기")}
            </button>
          )}
        </div>
      </fieldset>
      {(!projected || rest.length > 0) && (
        <article className="pq-remaining">
          <strong>
            {projected ? (
              <>
                {t("이후 대기")} · {rest.length}
              </>
            ) : (
              <>
                {t("남은 메시지")} {rest.length}
                {t("개")}
              </>
            )}
          </strong>
          <ol>
            {rest.map((row) => (
              <li key={row.key}>
                {taskLabel(row)} {row.review && row.reviewName} · {row.text}
              </li>
            ))}
          </ol>
        </article>
      )}
    </main>
  );
}
