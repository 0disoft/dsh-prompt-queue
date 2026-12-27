import { matchesDraft } from "./remote-queue.js";
import { Diagnostic } from "./diagnostic.jsx";
import { causeLabel, reasonCode } from "./execution.js";
import { AppendDialog } from "./append.jsx";
import { t } from "./i18n.js";
import { canResume } from "./state.js";
import { canTransfer, HOLD, MAX_TURNS } from "./wire.js";
import { taskLabel, nextReview, batchRemovalLabels } from "./progress.js";
import { memo, useCallback, useRef, useState } from "react";

export function Controls({ run, queue, sessionId: id, loadLists }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(null);
  const [applying, setApplying] = useState(false);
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
  const removalLabels = batchRemovalLabels(pending);
  const opening = useRef(false);
  const edit = useCallback(
    async (item) => {
      if (opening.current) return;
      opening.current = true;
      try {
        const paused = run.gate || (await queue.pause(id));
        const latest = queue.get(id);
        const target = item && latest?.pending.find((row) => row.key === item.key);
        if (
          !paused ||
          !latest?.active ||
          latest.runId !== run.runId ||
          !latest.reason ||
          latest.cancelling ||
          (item && !target)
        )
          return say(t("세션 또는 실행 상태를 다시 확인하세요."));
        setDraft({
          runId: latest.runId,
          key: target?.key,
          original: target?.text,
          text: target?.text ?? "",
          gate: latest.gate,
        });
        say("");
      } finally {
        opening.current = false;
      }
    },
    [queue, id, run.gate, run.runId],
  );
  async function apply() {
    const changed = () => !matchesDraft(queue.get(id), draft);
    const stale = () =>
      say(
        draft.gate
          ? t("검토 대상이 달라졌거나 이미 처리됐습니다. 최신 상태를 확인하세요.")
          : t("세션 또는 실행 상태를 다시 확인하세요."),
      );
    if (changed()) return stale();
    setApplying(true);
    try {
      const accepted = await queue.change(
        id,
        draft.key,
        draft.key ? "edit" : "insert",
        draft.text,
        draft,
      );
      if (!accepted && changed()) return stale();
      if (!accepted)
        return say(
          queue.get(id)?.notice ||
            t(
              "빈 메시지, 이미 제출한 항목 또는 {}턴 초과 여부를 확인하세요.",
              MAX_TURNS,
            ),
        );
      setDraft(null);
      say("");
    } finally {
      setApplying(false);
    }
  }
  const review = reason === HOLD.review;
  const code = reasonCode(run);
  const label = causeLabel(code);
  return (
    <section className="pq-run" data-live={active}>
      <div role="status">
        <b>{current?.batchName ?? pending[0]?.batchName ?? run.name}</b>{" "}
        {run.transferred ? (
          <>
            {t("완료")} {completed} · {t("전환")} {run.transferred} ·{" "}
          </>
        ) : (
          <>
            {completed}/{total} ·{" "}
          </>
        )}
        {t(status)}
      </div>
      {!run.transferred && (
        <>
          {" "}
          <progress
            aria-label={t("실행")}
            value={completed + skipped}
            max={total}
          />
          <div className="pq-run-meta">
            <span>
              {t("완료")} {completed} {t("· 건너뜀")} {skipped} {t("· 대기")}{" "}
              {pending.length}
              {run.autoSkipped > 0
                ? t(" · 자동 종료로 ") + run.autoSkipped + t("턴 절약")
                : ""}
              {run.cancelled ? t(" · 미완료 ") + run.cancelled : ""}
            </span>
            {reason && <b>{label || t(reason)}</b>}
          </div>
        </>
      )}
      {notice && notice !== label && <p role="alert">{notice}</p>}
      {(reason || run.cause) && (
        <Diagnostic
          mode="advanced"
          code={code}
          step={Math.min(total, completed + skipped + 1)}
        />
      )}
      {error && !draft && <p role="alert">{error}</p>}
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
          {run.gate && !draft && (
            <div
              key={run.gate.gateId}
              aria-live="polite"
              className="pq-current"
            >
              <strong>{t("승인 후 다음 전송")}</strong>
              <p>{pending[0].text}</p>
            </div>
          )}
          {run.sharedReview && (
            <label className="pq-auto">
              <input
                type="checkbox"
                checked
                onChange={() => queue.disableSharing(id)}
              />
              {t("다른 화면에서도 조작 허용 · 해제하면 이 화면에서만 조작")}
            </label>
          )}
          {run.background && (
            <label className="pq-auto">
              <input
                type="checkbox"
                checked
                onChange={() => queue.disableBackground(id)}
              />
              {t("창을 닫아도 계속 · 해제하면 다음 전송 보류")}
            </label>
          )}
          {adding && (
            <AppendDialog
              {...{ run, id, queue, loadLists }}
              close={() => setAdding(false)}
            />
          )}
          <div className="pq-run-actions">
            {reason ? (
              <button
                className="start"
                key={run.gate?.gateId}
                disabled={
                  !!draft ||
                  !canResume(run) ||
                  (review && run.sharedReview && !run.gate)
                }
                onClick={() =>
                  review && run.sharedReview
                    ? queue.approve(id, run.gate)
                    : queue.resume(id)
                }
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
              className="pq-link"
              disabled={!run.canAppend || !!draft}
              onClick={() => setAdding(true)}
            >
              {t("대기열에 추가")}
            </button>
            {canTransfer(run) && (
              <button
                disabled={!!draft || adding}
                onClick={async () => {
                  try {
                    await queue.transfer(id);
                  } catch (error) {
                    say(error.message);
                  }
                }}
              >
                {t("남은 {}턴을 기본 큐로 전환", pending.length)}
              </button>
            )}

            <button
              disabled={cancelling || !!draft || run.free <= 0}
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
            <button onClick={() => queue.stop(id, run.gate)}>
              {t("남은 전송 중단")}
            </button>
          </div>
          {current && (
            <article className="pq-current">
              <strong>
                {t("현재 턴 ·")} {taskLabel(current, true) || t("추가 지시")}
              </strong>
              <p>{current.text}</p>
            </article>
          )}
          {!!pending.some((item) => item.batch) && (
            <div className="pq-batches">
              {pending.map((item, i) => {
                if (!item.batch || pending[i - 1]?.batch === item.batch)
                  return null;
                let end = i + 1;
                while (
                  end < pending.length &&
                  pending[end].batch === item.batch
                )
                  end++;
                const act = (action) => queue.change(id, item.key, action);
                return (
                  <div className="pq-batch" key={item.key}>
                    <b>
                      {item.batchName} · {end - i}
                      {t("턴")}
                    </b>
                    <button
                      aria-label={t("대기 ") + (i + 1) + t("번째 목록 위로")}
                      disabled={!pending[i - 1]?.batch || cancelling}
                      onClick={() => act("batchUp")}
                    >
                      ↑
                    </button>
                    <button
                      aria-label={t("대기 ") + (i + 1) + t("번째 목록 아래로")}
                      disabled={!pending[end]?.batch || cancelling}
                      onClick={() => act("batchDown")}
                    >
                      ↓
                    </button>
                    <button
                      disabled={cancelling}
                      onClick={() => {
                        if (
                          confirm(
                            item.batchName + " · " + removalLabels.get(item.batch) +
                              "\n" + t("이 예약의 남은 턴을 모두 제거할까요?"),
                          )
                        )
                          act("removeBatch");
                      }}
                    >
                      {removalLabels.get(item.batch)}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {draft ? (
            <section>
              <b>{draft.key ? t("대기 메시지 편집") : t("다음 순서에 삽입")}</b>
              <textarea
                autoFocus
                rows={4}
                aria-label={t("실행 메시지")}
                readOnly={applying}
                value={draft.text}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              />
              {error && <p role="alert">{error}</p>}
              <div className="pq-run-draft-actions">
                <button disabled={applying} onClick={() => setDraft(null)}>
                  {t("편집 취소")}
                </button>
                <button disabled={applying || !draft.text.trim()} onClick={apply}>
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
              <section
                className="pq-pending"
                aria-label={t("남은 메시지 관리 ·") + pending.length}
              >
                <strong>
                  {t("남은 메시지 관리 ·")} {pending.length}
                </strong>
                {pending.map((item, i) => (
                  <Pending
                    key={item.key}
                    item={item}
                    first={!!item.batch && item.batch !== pending[i - 1]?.batch}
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
function PendingRow({ item, first, i, lastIndex, id, queue, edit }) {
  const act = (action) => queue.change(id, item.key, action);
  return (
    <article>
      {first && <b>{item.batchName}</b>}
      <strong>
        {i + 1}. {item.detached ? t("[조건부 반복 제외] ") : ""}
        {taskLabel(item, true) || t("추가 지시")}{" "}
        {item.review && item.reviewName && (
          <span className="pq-review-name"> · {item.reviewName}</span>
        )}
      </strong>
      <p>{item.text}</p>

      <div>
        <label>
          <input
            type="checkbox"
            checked={item.review}
            onChange={(event) =>
              queue.change(id, item.key, "review", event.target.checked)
            }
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
}
const Pending = memo(PendingRow);
