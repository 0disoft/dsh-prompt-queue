import { useState, useEffect } from "react";
import { t } from "./i18n.js";
import { reviewAfter, summary } from "./progress.js";

function label(code) {
  switch (code) {
    case "changed":
      return t("실행이 변경됨 · 다시 확인하세요.");
    case "access":
      return t("조작 권한 없음");
    case "capacity":
      return t("남은 자리 부족");
    case "size":
      return t("실행 저장 한도 8 MiB 초과");
    case "invalid":
      return t("본문 또는 실행 기록 확인 필요");
    case "busy":
      return t("대화 상태 확인 필요");
    case "inactive":
      return t("현재 대기열에서 확인되지 않음");
    case "running":
      return t("실행 중");
    case "review":
      return t("검토 대기");
    case "held":
      return t("전송 보류");
    case "queued":
      return t("예약 대기");
    default:
      return t("예약 가능");
  }
}

export function Reserve({ id, queue, plan, back }) {
  const [list, setList] = useState(null);
  const [picked, pick] = useState([]);
  const [details, setDetails] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [result, report] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const key = "pq-reservation:" + id;
  const selected = new Set(picked);
  const targets = (list?.sessions ?? [])
    .filter((row) => selected.has(row.session))
    .map(({ session, runId, revision }) => ({ session, runId, revision }));
  const targetIndexes = new Map(targets.map((row, i) => [row.session, i]));
  const send = (payload) => queue.bundle(id, payload);
  async function perform(task) {
    if (busy) return;
    setBusy(true);
    fail("");
    try {
      await task();
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function load(payload = { mode: "list" }) {
    const data = await send(payload);
    setList(data);
    const runs = (rows) => new Map(rows.map((row) => [row.session, row.runId]));
    const previous = runs(list?.sessions ?? []);
    const next = runs(data.sessions);
    pick((old) =>
      old.filter((s) => next.has(s) && previous.get(s) === next.get(s)),
    );
    setDetails(null);
  }
  useEffect(() => {
    perform(async () => {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const { id: ticketId, targets: reserved } = JSON.parse(saved);
        const lookup = { mode: "receipt", id: ticketId, targets: reserved };
        setReceipt(lookup);
        report(await send(lookup));
      } else await load();
    });
  }, []);
  function clear() {
    sessionStorage.removeItem(key);
    setReceipt(null);
    report(null);
    setDetails(null);
  }
  async function reserve() {
    const ticket = { mode: "receipt", targets, id: crypto.randomUUID() };
    // Keep the lookup key only. Never replay the reservation after a timeout.
    sessionStorage.setItem(key, JSON.stringify(ticket));
    setReceipt(ticket);
    try {
      const response = await send({
        ...ticket,
        mode: "reserve",
        created: Date.now(),
        plan,
      });
      if (!response.accepted) {
        clear();
        setDetails(response.details);
        fail(t("예약된 대화가 없습니다."));
      } else report(response);
    } catch (e) {
      if (e.rejected) clear();
      throw e;
    }
  }
  return (
    <section className="pq-reserve">
      <strong>{t("여러 대화에 예약")}</strong>
      {error && <p role="alert">{error}</p>}
      {receipt ? (
        <>
          <p role="status">
            {result?.accepted
              ? t(
                  "선택한 대화 {}개에 각각 {}턴을 예약했습니다.",
                  receipt.targets.length,
                  result.added,
                )
              : t("영수증을 확인하세요. 자동으로 다시 예약하지 않습니다.")}
          </p>
          {receipt.targets.map(({ session }, i) => (
            <p key={session}>
              {session} {result?.accepted && <b>{label(result.results[i])}</b>}
            </p>
          ))}
          <div className="pq-actions">
            <button
              disabled={busy}
              onClick={() => perform(async () => report(await send(receipt)))}
            >
              {t("다시 확인")}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                clear();
                back();
              }}
            >
              {t("직접 확인 후 닫기")}
            </button>
          </div>
        </>
      ) : (
        <>
          {list && (
            <label className="pq-auto">
              <input
                type="checkbox"
                checked={list.enabled}
                disabled={busy}
                onChange={(e) =>
                  perform(() =>
                    load({ mode: "settings", enabled: e.target.checked }),
                  )
                }
              />
              {t("이 프로필에서 새 묶음 예약 허용")}
            </label>
          )}
          {list?.enabled && (
            <>
              <p>
                {t(
                  "조작 가능한 고급 실행을 2개 이상 선택하세요. 다른 창에서는 공유 검토를 켜세요.",
                )}
              </p>
              <p>
                {t(
                  "한 곳이라도 불가능하면 전체 예약을 취소합니다. 예약 후 실제 전송은 대화별로 진행됩니다.",
                )}
              </p>
              <strong role="status">
                {targets.length} / {list.sessions.length} · {plan.name} ·{" "}
                {plan.items.length}
                {t("턴")}
              </strong>
              {list.sessions.map((row) => {
                const index = targetIndexes.get(row.session) ?? -1;
                const detail = details?.[index];
                return (
                  <label className="pq-target" key={row.session}>
                    <input
                      type="checkbox"
                      checked={index >= 0}
                      disabled={busy}
                      onChange={(e) => {
                        pick(
                          e.target.checked
                            ? [...picked, row.session]
                            : picked.filter((x) => x !== row.session),
                        );
                        setDetails(null);
                      }}
                    />
                    <span>
                      <strong>{row.name}</strong>
                      <small>{row.session}</small>
                    </span>
                    <span className="pq-space">
                      {t("남은 자리 {}턴", detail?.free ?? row.free)}
                      {detail && (
                        <b>
                          {label(detail.reason)}{" "}
                          {detail.review && t("검토 대기")}
                        </b>
                      )}
                    </span>
                  </label>
                );
              })}
              <p>
                <b>
                  {plan.name} · {t("각 대화에 같은 본문 추가")}
                </b>
                <br />
                {summary(plan.items)}
              </p>
              <ol>
                {plan.items.map((x, i) => (
                  <li key={i}>
                    {x.text}
                    {reviewAfter(plan.items, i) && (
                      <b>
                        {" "}
                        · {t("완료 후 검토")} {x.reviewName}
                      </b>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
          <div className="pq-actions">
            <button disabled={busy} onClick={back}>
              {t("취소")}
            </button>
            <button disabled={busy} onClick={() => perform(() => load())}>
              {t("다시 확인")}
            </button>
            {list?.enabled &&
              (details ? (
                <button
                  className="start"
                  disabled={busy || details.some((d) => d.reason)}
                  onClick={() => perform(reserve)}
                >
                  {t("{}개 대화에 예약", targets.length)}
                </button>
              ) : (
                <button
                  className="start"
                  disabled={busy || targets.length < 2}
                  onClick={() =>
                    perform(async () =>
                      setDetails(
                        (await send({ mode: "preview", plan, targets }))
                          .details,
                      ),
                    )
                  }
                >
                  {t("미리보기")}
                </button>
              ))}
          </div>
        </>
      )}
    </section>
  );
}
