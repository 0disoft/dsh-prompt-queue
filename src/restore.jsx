import { useState } from "react";

export function Restore({ record, queue, id, refresh, close }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { state, result } = record;
  const { current, pending, name, completed, total, skipped } = state;
  async function choose(action) {
    if (
      action === "discard" &&
      !confirm(
        "이 세션의 저장된 실행을 폐기할까요? DSH에 이미 보낸 턴은 계속됩니다.",
      )
    )
      return;
    if (
      result === "unknown" &&
      action !== "discard" &&
      !confirm("DSH 기록을 직접 확인했나요? 이 요청은 다시 보내지 않습니다.")
    )
      return;
    setBusy(true);
    try {
      if (action === "discard") await queue.discard(id, record);
      else queue.recover(id, record, action);
      close();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <main className="pq-restore">
      <strong>저장된 실행 · {name}</strong>
      <p>
        완료 {completed}/{total} · 건너뜀 {skipped} · 대기 {pending.length}
      </p>
      {current && (
        <details open>
          <summary>직전 요청</summary>
          <p style={{ whiteSpace: "pre-wrap" }}>{current.text}</p>
        </details>
      )}
      <p>
        {
          {
            owned:
              "다른 창에서 이 세션을 실행 중입니다. 원래 창에서 계속하세요.",
            ready: "남은 지시를 복구한 뒤 재개를 눌러 주세요.",
            completed: "DSH 기록에서 직전 요청의 정상 종료를 확인했습니다.",
            unknown:
              "기록이 불완전하거나 정상 종료를 확인하지 못했습니다. 대화와 작업 결과를 직접 확인하세요. 직전 요청은 재전송하지 않습니다.",
            busy: "DSH에 처리 중인 요청이 있습니다. 종료 후 다시 확인하세요.",
          }[result]
        }
      </p>
      <details>
        <summary>남은 메시지 {pending.length}개</summary>
        <ol>
          {pending.map((row) => (
            <li key={row.key}>{row.text}</li>
          ))}
        </ol>
      </details>
      <p>
        다른 창에서 실행 중이면 해당 창에서 계속하세요. 복구하면 이전 실행의
        다음 전송이 차단됩니다.
      </p>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        <div>
          {result !== "busy" && result !== "owned" && (
            <button className="start" onClick={() => choose("done")}>
              {result === "unknown" ? "직전 요청 완료로 처리" : "실행 복구"}
            </button>
          )}
          {result === "unknown" && (
            <button onClick={() => choose("skip")}>직전 요청 건너뛰기</button>
          )}
          <button onClick={refresh}>기록 다시 확인</button>
          {result !== "owned" && (
            <button onClick={() => choose("discard")}>기록 폐기</button>
          )}
        </div>
      </fieldset>
    </main>
  );
}
