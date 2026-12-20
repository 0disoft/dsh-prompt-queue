import { useState, useRef } from "react";
const labels = {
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
export function History({ storage }) {
  const dialog = useRef(null);
  const [data, setData] = useState(null),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  async function load(action) {
    setBusy(true);
    fail("");
    try {
      setData(await storage({ operation: "history", action }));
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
        실행 요약
      </button>
      <dialog
        ref={dialog}
        className="pq-picker"
        aria-label="실행 요약"
        onCancel={(e) => e.stopPropagation()}
      >
        <div>
          <strong>실행 요약</strong>
          <button onClick={() => dialog.current.close()}>요약 닫기</button>
        </div>
        <p>
          이 프로필에서 설정 후 시작한 최근 20회만 보관합니다. 대기 시간을
          포함하며 본문, 응답, 경로, 토큰은 기록하지 않습니다. 미발견은 모델의
          보고입니다.
        </p>
        <small>최신순 · 단계 번호는 처음 등록된 순서입니다.</small>
        {error && <p role="alert">{error}</p>}
        {data && (
          <>
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={data.enabled}
                onChange={(e) => {
                  if (
                    !e.target.checked &&
                    !confirm(
                      "보관을 끄고 저장된 요약과 진행 중인 요약을 모두 삭제할까요?",
                    )
                  )
                    return;
                  load(e.target.checked ? "enable" : "disable");
                }}
              />
              실행 요약 보관
            </label>
            <button disabled={busy} onClick={() => load("list")}>
              요약 새로고침
            </button>
            {!data.items.length && <p>저장된 요약이 없습니다.</p>}
            {data.items.map((item, i) => (
              <details key={i}>
                <summary>
                  {item.recovered ? "복구 · " : ""}
                  {labels[item.end]} · 완료 {item.completed}/{item.total} ·
                  사용자 생략 {item.manual} · 자동 생략 {item.auto} · 미완료{" "}
                  {item.unfinished} · {item.ms.toLocaleString()}ms
                </summary>
                <ol>
                  {item.steps.map(({ kind, ms }, j) => (
                    <li key={j}>
                      {labels[kind]} · {ms.toLocaleString()}ms
                    </li>
                  ))}
                </ol>
              </details>
            ))}
          </>
        )}
      </dialog>
    </>
  );
}
