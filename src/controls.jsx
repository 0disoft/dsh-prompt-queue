import { MAX_TURNS } from "./wire.js";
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
          `빈 메시지, 이미 제출한 항목 또는 ${MAX_TURNS}턴 초과 여부를 확인하세요.`,
      );
    setDraft(null);
    say("");
  }
  const review = reason === "검토 대기";
  return (
    <section className="pq-run">
      <div role="status">
        <b>{run.name}</b> {completed}/{total} · {status}
      </div>
      <progress value={completed + skipped} max={total} />
      <div>
        <span>
          완료 {completed} · 건너뜀 {skipped} · 대기 {pending.length}
          {run.autoSkipped > 0
            ? " · 자동 종료로 " + run.autoSkipped + "턴 절약"
            : ""}
          {run.cancelled ? " · 미완료 " + run.cancelled : ""}
        </span>
        {reason && <b>{reason}</b>}
      </div>
      {notice && <p role="alert">{notice}</p>}
      {active && (
        <>
          <small>
            {current && taskLabel(current)}{" "}
            {run.waitingReview && "검토 중 · " + run.waitingReview}
          </small>
          <small>{nextReview(current, pending)}</small>
          {current && (
            <details>
              <summary>현재 턴 · {current.text.slice(0, 48)}</summary>
              <p>{current.text}</p>
            </details>
          )}
          {review && (
            <p>
              답변을 확인한 뒤 승인하세요. 이 창을 닫아도 검토 대기가
              유지됩니다.
            </p>
          )}
          <div>
            {reason ? (
              <button
                className="start"
                disabled={
                  !!draft || cancelling || (!!current && reason !== "일시정지")
                }
                onClick={() => queue.resume(id)}
              >
                {review ? "승인 후 계속" : "재개"}
              </button>
            ) : (
              <button
                disabled={!pending.length}
                onClick={() => queue.pause(id)}
              >
                일시정지
              </button>
            )}
            <button
              disabled={cancelling || !!draft || total >= MAX_TURNS}
              onClick={() => edit()}
            >
              다음 지시 삽입
            </button>
            <button
              disabled={!run.canCancel}
              onClick={() => {
                if (confirm("현재 DSH 턴을 취소하고 남은 전송도 중단할까요?"))
                  queue.cancel(id);
              }}
            >
              현재 턴 취소
            </button>
            <button onClick={() => queue.stop(id)}>남은 전송 중단</button>
          </div>
          {draft ? (
            <section>
              <b>{draft.key ? "대기 메시지 편집" : "다음 순서에 삽입"}</b>
              <textarea
                autoFocus
                rows={4}
                aria-label="실행 메시지"
                value={draft.text}
                onChange={(e) => setDraft({ ...draft, text: e.target.value })}
              />
              {error && <p role="alert">{error}</p>}
              <div>
                <button onClick={() => setDraft(null)}>편집 취소</button>
                <button disabled={!draft.text.trim()} onClick={apply}>
                  적용
                </button>
              </div>
              <small>
                편집 후 재개를 눌러야 전송됩니다. 저장된 목록은 유지됩니다.
              </small>
            </section>
          ) : (
            !!pending.length && (
              <details className="pq-pending" open={!!reason}>
                <summary>남은 메시지 관리 · {pending.length}</summary>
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
              </details>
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
    <section>
      <details>
        <summary>
          {i + 1}. {item.detached ? "[조건부 반복 제외] " : ""}
          {taskLabel(item)} {item.review && item.reviewName} ·{" "}
          {item.text.slice(0, 60)}
        </summary>
        <p>{item.text}</p>
      </details>
      <div>
        <label>
          <input
            type="checkbox"
            checked={item.review}
            onChange={() => act("review")}
          />{" "}
          완료 후 검토
        </label>
        <button
          aria-label={"대기 " + (i + 1) + "번 위로"}
          disabled={!i}
          onClick={() => act("up")}
        >
          ↑
        </button>
        <button
          aria-label={"대기 " + (i + 1) + "번 아래로"}
          disabled={i === lastIndex}
          onClick={() => act("down")}
        >
          ↓
        </button>
        <button onClick={() => edit(item)}>수정</button>
        <button onClick={() => act("skip")}>건너뛰기</button>
      </div>
    </section>
  );
});
