import { t } from "./i18n.js";
import { canResume } from "./state.js";
import { HOLD, MAX_TURNS } from "./wire.js";
import { taskLabel, nextReview } from "./progress.js";
import { memo, useCallback, useState } from "react";

export function Controls({ run, queue, sessionId: id }) {
  const [draft, setDraft] = useState(null);
  const [error, say] = useState("");
  const {
    completed,
    total,
    skipped,
    pending,
    current,
    reason,
    status,
    notice,
    active,
    cancelling,
  } = run;
  const edit = useCallback(
    (item) => {
      queue.pause(id);
      setDraft({ key: item?.key, text: item?.text ?? "" });
      say("");
    },
    [queue, id],
  );
  function apply() {
    if (!queue.change(id, draft.key, draft.key ? "edit" : "insert", draft.text))
      return say(
        queue.get(id)?.notice ||
          t(
            "빈 메시지, 이미 제출한 항목 또는 {}턴 초과 여부를 확인하세요.",
            MAX_TURNS,
          ),
      );
    setDraft(null);
    say("");
  }
  const review = reason === HOLD.review;
  return (
    <section className="pq-run" data-live={active}>
      <div role="status">
        <b>{run.name}</b> {completed}/{total} ·{" "}
        {status === "완료" ? t(status) : status}
      </div>
      <progress value={completed + skipped} max={total} />
      <div className="pq-run-meta">
        <span>
          {t("완료")} {completed} {t("· 건너뜀")} {skipped} {t("· 대기")}{" "}
          {pending.length}
          {run.autoSkipped > 0
            ? t(" · 자동 종료로 ") + run.autoSkipped + t("턴 절약")
            : ""}
          {run.cancelled ? t(" · 미완료 ") + run.cancelled : ""}
        </span>
        {reason && <b>{t(reason)}</b>}
      </div>
      {notice && <p role="alert">{notice}</p>}
      {active && (
        <>
          {run.waitingReview && (
            <small>{t("검토 중 · ") + run.waitingReview}</small>
          )}
          <small>{nextReview(current, pending)}</small>

          {review && (
            <p>
              {t(
                "답변을 확인한 뒤 승인하세요. 이 창을 닫아도 검토 대기가 유지됩니다.",
              )}
            </p>
          )}
          <div className="pq-run-actions">
            {reason ? (
              <button
                className="start"
                disabled={!!draft || !canResume(run)}
                onClick={() => queue.resume(id)}
              >
                {review ? t("승인 후 계속") : t("재개")}
              </button>
            ) : (
              <button
                disabled={!pending.length}
                onClick={() => queue.pause(id)}
              >
                {t("일시정지")}
              </button>
            )}
            <button
              disabled={cancelling || !!draft || total >= MAX_TURNS}
              onClick={() => edit()}
            >
              {t("다음 지시 삽입")}
            </button>
            <button
              className="pq-danger"
              disabled={!run.canCancel}
              onClick={() => {
                if (
                  confirm(t("현재 DSH 턴을 취소하고 남은 전송도 중단할까요?"))
                )
                  queue.cancel(id);
              }}
            >
              {t("현재 턴 취소")}
            </button>
            <button onClick={() => queue.stop(id)}>
              {t("남은 전송 중단")}
            </button>
          </div>
          {current && (
            <article className="pq-current">
              <strong>
                {t("현재 턴 ·")} {taskLabel(current) || t("추가 지시")}
              </strong>
              <p>{current.text}</p>
            </article>
          )}
          {draft ? (
            <section>
              <b>{draft.key ? t("대기 메시지 편집") : t("다음 순서에 삽입")}</b>
              <textarea
                autoFocus
                rows={4}
                aria-label={t("실행 메시지")}
                value={draft.text}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              />
              {error && <p role="alert">{error}</p>}
              <div className="pq-run-draft-actions">
                <button onClick={() => setDraft(null)}>{t("편집 취소")}</button>
                <button disabled={!draft.text.trim()} onClick={apply}>
                  {t("적용")}
                </button>
              </div>
              <small>
                {t(
                  "편집 후 재개를 눌러야 전송됩니다. 저장된 목록은 유지됩니다.",
                )}
              </small>
            </section>
          ) : (
            !!pending.length && (
              <section className="pq-pending">
                <strong>
                  {t("남은 메시지 관리 ·")} {pending.length}
                </strong>
                {pending.map((item, i) => (
                  <Pending
                    key={item.key}
                    item={item}
                    i={i}
                    lastIndex={pending.length - 1}
                    id={id}
                    queue={queue}
                    edit={edit}
                  />
                ))}
              </section>
            )
          )}
        </>
      )}
    </section>
  );
}
const Pending = memo(function Pending({ item, i, lastIndex, id, queue, edit }) {
  const act = (action) => queue.change(id, item.key, action);
  return (
    <article>
      <strong>
        {i + 1}. {item.detached ? t("[조건부 반복 제외] ") : ""}
        {taskLabel(item) || t("추가 지시")} {item.review && item.reviewName}
      </strong>
      <p>{item.text}</p>

      <div>
        <label>
          <input
            type="checkbox"
            checked={item.review}
            onChange={() => act("review")}
          />{" "}
          {t("완료 후 검토")}
        </label>
        <button
          aria-label={t("대기 ") + (i + 1) + t("번 위로")}
          disabled={!i}
          onClick={() => act("up")}
        >
          ↑
        </button>
        <button
          aria-label={t("대기 ") + (i + 1) + t("번 아래로")}
          disabled={i === lastIndex}
          onClick={() => act("down")}
        >
          ↓
        </button>
        <button onClick={() => edit(item)}>{t("수정")}</button>
        <button onClick={() => act("skip")}>{t("건너뛰기")}</button>
      </div>
    </article>
  );
});
