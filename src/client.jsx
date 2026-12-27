import { t, languages, setLanguage, currentLanguage } from "./i18n.js";
import { admission, watchCapacity } from "./execution.js";
import { Diagnostic } from "./diagnostic.jsx";
import { starterLists } from "./starter.js";
import { History } from "./history.jsx";
import { Restore } from "./restore.jsx";
import { remoteQueue, checkCapabilities } from "./remote-queue.js";
import { Controls } from "./controls.jsx";
import {
  memo,
  useEffect,
  useCallback,
  useState,
  useRef,
  useSyncExternalStore,
} from "react";

import { initial } from "./library.js";
import { Editor } from "./editor.jsx";
import { layout } from "./layout.js";
const StableEditor = memo(Editor);
import { createSubmissions } from "./submission.js";
const submissions = createSubmissions(request, () => sessionStorage);
function storage(doc) {
  return doc?.operation === "native" ? submissions.send(doc) : request(doc);
}
async function request(doc) {
  const command = doc?.operation === "command" || doc?.operation === "native";
  if (command)
    await checkCapabilities(doc, async () => {
      const response = await fetch("./prompt-queue/v2/commands", {
        headers: { "X-Prompt-Queue": "2" },
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      return response.ok ? response.json() : null;
    });
  const response = await fetch(
    command ? "./prompt-queue/v2/commands" : "./prompt-queue/presets",
    {
      method: doc ? "POST" : "GET",
      headers: {
        "X-Prompt-Queue": command ? "2" : "1",
        "Content-Type": "application/json",
      },
      redirect: "error",
      keepalive: doc?.action === "detach",
      signal: AbortSignal.timeout(8000),
      body: doc ? JSON.stringify(doc) : undefined,
    },
  );
  if (command && [404, 405, 426].includes(response.status))
    throw Object.assign(
      Error(t("호스트와 화면의 Prompt Queue 버전을 맞추고 새로고침하세요.")),
      { rejected: true },
    );
  if (doc?.operation === "command") {
    if (response.ok) return response.json();
    if (response.status === 410)
      throw Object.assign(
        Error(
          t(
            "7일이 지나 요청이 만료됐습니다. 다시 등록하기 전에 실행 기록을 확인하세요.",
          ),
        ),
        { rejected: true },
      );
    if (doc.action === "receipt" && [409, 423].includes(response.status))
      throw Error(t("직전 요청의 결과를 확인할 수 없습니다."));
    throw Object.assign(
      Error(
        response.status === 423
          ? t("다른 호스트 또는 이전 버전의 실행 기록을 확인하세요.")
          : response.status === 409 && doc.action === "approve"
            ? t(
                "검토 대상이 달라졌거나 이미 처리됐습니다. 최신 상태를 확인하세요.",
              )
            : response.status === 413
              ? t(
                  "저장 용량을 초과했습니다. 목록은 2 MiB, 실행은 8 MiB까지 저장됩니다.",
                )
              : t("세션 또는 실행 상태를 다시 확인하세요."),
      ),
      { rejected: response.status < 500 },
    );
  }
  if (doc?.operation === "native") {
    const rejected = (message) =>
      Object.assign(Error(message), { rejected: true });
    if (response.status === 422)
      throw rejected(
        t("같은 등록 번호에 다른 요청이 있습니다. 대기열을 확인하세요."),
      );
    if (response.status === 413)
      throw rejected(
        t(
          "저장 용량을 초과했습니다. 목록은 2 MiB, 실행은 8 MiB까지 저장됩니다.",
        ),
      );
    if (response.status === 409)
      throw Object.assign(
        Error(
          t(
            "남은 자리 {}턴 · 요청 {}턴. 전체 등록을 취소했습니다.",
            (await response.json()).available,
            doc.count ?? doc.texts.length,
          ),
        ),
        { code: "capacity", rejected: true },
      );
    if (response.status === 503)
      throw rejected(
        t("기본 큐를 사용할 수 없습니다. 고급 실행을 선택하세요."),
      );
    if (response.status === 423)
      throw rejected(t("고급 실행 기록을 먼저 확인하세요."));
    if (response.ok) return response.json();
    throw Error(
      t(
        "등록 결과를 확인할 수 없습니다. 다시 시도하기 전에 대화와 기본 큐를 확인하세요.",
      ),
    );
  }
  if (response.status === 409 && doc?.operation === "run")
    throw Error(
      t("다른 창에서 실행 기록을 변경했습니다. PQ를 다시 열어 주세요."),
    );
  if (response.status === 409) {
    throw Object.assign(Error(t("다른 창에서 저장한 변경이 있습니다.")), {
      latest: await response.json(),
    });
  }
  if (response.status === 413)
    throw Error(
      t("저장 용량을 초과했습니다. 목록은 2 MiB, 실행은 8 MiB까지 저장됩니다."),
    );
  if (!response.ok)
    throw Error(
      t("저장소를 확인하세요. 다른 창에서 변경했다면 다시 열어 주세요."),
    );
  return response.json();
}

function preferences(action, id) {
  return storage({ operation: "preferences", action, id });
}

async function loadLists() {
  const [initialDoc, initialPrefs] = await Promise.all([
    storage(),
    preferences("read").catch(() => null),
  ]);
  return {
    initialDoc: starterLists(initialDoc),
    initialPrefs,
    writable: true,
  };
}

function Header({ pref, dirty, saving, change, children = null }) {
  return (
    <header>
      <strong>Prompt Queue</strong>
      <select
        className="pq-language"
        aria-label={t("언어")}
        value={pref}
        disabled={saving}
        onChange={(event) => {
          if (
            dirty.current &&
            !confirm(t("저장하지 않은 목록과 원문 변경을 버릴까요?"))
          )
            return;
          dirty.current = false;

          const value = event.target.value;
          try {
            localStorage.setItem(preferenceKey, value);
          } catch {}
          change(value);
        }}
      >
        <option value="">{t("자동")} · DSH</option>
        {Object.entries(languages).map(([code, label]) => (
          <option key={code} value={code}>
            {label}
          </option>
        ))}
      </select>
      <History storage={storage} />
      {children}
    </header>
  );
}

function Settings({ hostLanguage, draft }) {
  const [data, loaded] = useState(null);
  const [error, fail] = useState("");
  const [saving, setSaving] = useState(false);
  const dirty = useRef(!!draft.current);
  const [pref, setPref] = useState(readPreference);
  const [ticket, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setLanguage(pref || hostLanguage());
    fail("");
    loaded(null);
    loadLists()
      .then((next) => {
        if (live) loaded(next);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [pref, ticket, hostLanguage]);
  async function save(doc) {
    setSaving(true);
    try {
      return await storage(doc);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="pq-window pq-settings" lang={currentLanguage()}>
      <style>{styles + layout}</style>
      <Header
        pref={pref}
        dirty={dirty}
        saving={saving}
        change={(value) => {
          draft.current = null;
          setPref(value);
        }}
      />

      {error ? (
        <main role="alert">
          {error}{" "}
          <button onClick={() => retry(ticket + 1)}>{t("다시 확인")}</button>
        </main>
      ) : data ? (
        <Editor
          {...data}
          draft={draft}
          save={save}
          preferences={preferences}
          dirty={dirty}
          busy={saving}
        />
      ) : (
        <main>{t("불러오는 중…")}</main>
      )}
    </div>
  );
}

function RunOption({ label, disabled, checked, change }) {
  return (
    <label className="pq-auto">
      <input
        type="checkbox"
        disabled={disabled}
        aria-label={t("이번 실행만") + " · " + label}
        checked={checked}
        onChange={(e) => change(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

const preferenceKey = "prompt-queue.language";
function readPreference() {
  try {
    const value = localStorage.getItem(preferenceKey);
    if (value && Object.hasOwn(languages, value)) return value;
  } catch {}
  return "";
}

/** @param {{ sessionId: string, queue: ReturnType<typeof remoteQueue>, sessions: Parameters<typeof watchCapacity>[0], hostLanguage: () => string }} props */
function Composer({ sessionId, queue, hostLanguage, sessions }) {
  const [preference, setPreference] = useState(readPreference);
  const dialog = useRef(null);
  const run = useSyncExternalStore(
    useCallback((fn) => queue.subscribe(sessionId, fn), [sessionId, queue]),
    () => queue.get(sessionId),
  );
  const active = !!run?.active;
  const [data, setData] = useState(null);
  const [record, setRecord] = useState(null);
  const [problem, fail] = useState("");
  const dirty = useRef(false);
  const [saving, setSaving] = useState(false);
  const save = useCallback(async (doc) => {
    setSaving(true);
    try {
      return await storage(doc);
    } finally {
      setSaving(false);
    }
  }, []);
  const [advanced, setAdvanced] = useState(false);
  const [autoResume, setAutoResume] = useState(false);
  const [background, setBackground] = useState(false);
  const [sharedReview, setSharedReview] = useState(false);
  useEffect(() => {
    return queue.watchResume(sessionId);
  }, [queue, sessionId]);
  useEffect(() => {
    if (active) {
      setAdvanced(true);
      if (run?.automatic || run?.sharedReview) setRecord(null);
      setAutoResume(false);
      setBackground(false);
      setSharedReview(false);
    }
  }, [active, run?.automatic, run?.sharedReview]);
  const [feedback, setFeedback] = useState(null);
  const [receipt, setReceipt] = useState(null);
  useEffect(() => {
    if (!active) setReceipt(submissions.pending(sessionId));
  }, [active, sessionId]);
  const [receiptIssue, setReceiptIssue] = useState("");
  async function resolveBatch(action) {
    if (
      action === "acknowledge" &&
      !confirm(
        t(
          "대화와 대기열을 확인했나요? 이 묶음은 다시 보내지 않으며 전환 중이던 고급 실행 기록도 닫습니다.",
        ),
      )
    )
      return;
    setSaving(true);
    setReceiptIssue("");
    try {
      const result = await submissions.check(sessionId, action);
      const remaining = submissions.pending(sessionId);
      setReceipt(remaining);
      if (!remaining) {
        setRecord(null);
        fail("");
        if (!data) await open();
        setFeedback(
          result?.added
            ? { text: t("기본 큐에 {}턴을 등록했습니다.", result.added) }
            : null,
        );
      }
    } catch {
      setReceiptIssue(
        t(
          "등록 결과 조회에 실패했습니다. 연결을 확인하고 다시 조회하세요. 메시지는 재전송하지 않았습니다.",
        ),
      );
      setReceipt(submissions.pending(sessionId));
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    if (run?.transferred) setAdvanced(false);
  }, [run]);
  const [waiting, setWaiting] = useState(null);
  useEffect(() => {
    setWaiting(null);
    if (data && !active && !advanced)
      return watchCapacity(sessions, sessionId, setWaiting);
  }, [data, active, advanced, sessionId, sessions]);
  const sending = useRef(false);
  const start = useCallback(
    async (plan, onAccepted) => {
      if (
        sending.current ||
        submissions.pending(sessionId) ||
        queue.get(sessionId)?.active
      )
        return false;
      setFeedback(null);
      if (advanced) {
        sending.current = true;
        try {
          await queue.start(
            sessionId,
            plan,
            autoResume,
            background,
            sharedReview,
          );
          setBackground(false);
          setSharedReview(false);
          onAccepted?.();
          return true;
        } catch (e) {
          setFeedback({ error: true, text: e.message });
          return false;
        } finally {
          sending.current = false;
        }
      }
      const info = admission(plan, false, waiting);
      if (info.blocked) {
        setFeedback({
          error: true,
          text: info.detail,
          code: info.shortage ? "capacity" : "guided",
        });
        return false;
      }
      sending.current = true;
      setSaving(true);
      try {
        const texts = plan.items.map((item) => item.text);
        const result = await storage({
          operation: "native",
          session: sessionId,
          texts,
        });
        if (result.added !== texts.length) throw new Error();
        setFeedback({
          text: t("기본 큐에 {}턴을 등록했습니다.", texts.length),
        });
        onAccepted?.();
        return true;
      } catch (error) {
        setFeedback({
          error: true,
          code: error.code === "capacity" ? "capacity" : "host",
          text:
            error instanceof TypeError ||
            error instanceof DOMException ||
            !error.message
              ? t(
                  "등록 결과를 확인할 수 없습니다. 다시 시도하기 전에 대화와 기본 큐를 확인하세요.",
                )
              : error.message,
        });
        return false;
      } finally {
        setReceipt(submissions.pending(sessionId));
        sending.current = false;
        setSaving(false);
      }
    },
    [sessionId, queue, advanced, waiting, autoResume, background, sharedReview],
  );
  const opening = useRef(0);
  function close() {
    if (saving) return;
    if (
      dirty.current &&
      !confirm(t("저장하지 않은 목록과 원문 변경을 버릴까요?"))
    )
      return;
    opening.current++;
    dirty.current = false;
    setData(null);
    if (!queue.get(sessionId)?.active) setAdvanced(false);
    setAutoResume(false);
    setBackground(false);
    setSharedReview(false);
    dialog.current.close();
  }
  async function open(language = readPreference()) {
    setPreference(language);
    setLanguage(language || hostLanguage());
    const ticket = ++opening.current;
    setReceiptIssue("");
    if (!dialog.current.open) dialog.current.showModal();
    setFeedback(null);
    setRecord(null);
    fail("");
    setData(null);
    if (!queue.get(sessionId)?.active) {
      try {
        const prior = submissions.pending(sessionId);
        const result = await submissions.check(sessionId).catch(() => null);
        if (ticket !== opening.current) return;
        const unresolved = submissions.pending(sessionId);
        setReceipt(unresolved);
        if (prior && result?.added && !unresolved)
          setFeedback({
            text: t("기본 큐에 {}턴을 등록했습니다.", result.added),
          });
        const stored = unresolved ? null : await queue.inspect(sessionId);
        if (ticket !== opening.current) return;
        if (stored) {
          setAdvanced(true);
          setRecord(stored);
          return;
        }
      } catch (e) {
        if (ticket === opening.current) fail(e.message);
        return;
      }
    }
    let data;
    try {
      data = await loadLists();
    } catch {
      data = { initialDoc: starterLists(initial()), writable: false };
    }
    if (ticket === opening.current) setData(data);
  }
  return (
    <>
      <button
        type="button"
        title="Prompt Queue"
        onClick={() => open()}
        style={{
          borderRadius: 10,
          padding: "4px 9px",
          background: "color-mix(in srgb,currentColor 9%,transparent)",
          color: "inherit",
          fontSize: 12,
          cursor: "pointer",
        }}
      >
        PQ
        {run && !run.transferred
          ? " " + run.completed + "/" + run.total + (run.reason ? " Ⅱ" : "")
          : ""}
      </button>
      <dialog
        ref={dialog}
        className="pq-window"
        lang={currentLanguage()}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <style>{styles + layout}</style>
        <Header
          pref={preference}
          saving={saving || active || !!record}
          dirty={dirty}
          change={open}
        >
          <button disabled={saving} onClick={close}>
            {t("닫기")}
          </button>
        </Header>

        {receipt && !active && (
          <div className="pq-mode">
            <small role="alert">
              {receipt.status === "wake"
                ? t(
                    "등록은 확인됐지만 실행 시작은 불확실합니다. 메시지를 다시 넣지 않고 시작만 요청할 수 있습니다.",
                  )
                : t(
                    "등록 결과를 확인할 수 없습니다. 다시 시도하기 전에 대화와 기본 큐를 확인하세요.",
                  )}
            </small>
            {receiptIssue && <small role="alert">{receiptIssue}</small>}
            <Diagnostic
              mode="native"
              step={1}
              code={
                receiptIssue
                  ? "host"
                  : receipt.status === "wake"
                    ? "wake"
                    : "unknown"
              }
            />
            <div>
              <button disabled={saving} onClick={() => resolveBatch("status")}>
                {t("등록 결과 조회")}
              </button>
              {receipt.status === "wake" && (
                <button disabled={saving} onClick={() => resolveBatch("wake")}>
                  {t("실행 시작만 재시도")}
                </button>
              )}
              <button
                disabled={saving}
                onClick={() => resolveBatch("acknowledge")}
              >
                {t("직접 확인 후 닫기")}
              </button>
            </div>
          </div>
        )}
        {data && !receipt && !active && !record && !problem && (
          <div className="pq-mode">
            <div className="pq-mode-choice">
              {[false, true].map((mode) => (
                <button
                  key={String(mode)}
                  type="button"
                  disabled={saving}
                  aria-pressed={advanced === mode}
                  onClick={() => {
                    if (!mode) {
                      setAutoResume(false);
                      setBackground(false);
                      setSharedReview(false);
                    }
                    setAdvanced(mode);
                    setFeedback(null);
                  }}
                >
                  {mode ? t("고급 실행") : t("기본 큐")}
                </button>
              ))}
              <small>
                {advanced
                  ? t("검토 지점 · 조건부 반복 · 실행 복구")
                  : t("DSH에 일괄 등록 · 최대 100턴 대기")}
              </small>
            </div>
            {advanced && (
              <fieldset className="pq-options">
                <legend>{t("이번 실행만")}</legend>
                <RunOption
                  label={t(
                    "세션을 다시 열면 정상 완료가 확인된 턴 다음부터 자동으로 이어가기",
                  )}
                  disabled={saving}
                  checked={autoResume}
                  change={setAutoResume}
                />
                <RunOption
                  label={t("창을 닫아도 계속 (DSH 호스트 실행 중에만)")}
                  disabled={saving}
                  checked={background}
                  change={setBackground}
                />
                <RunOption
                  label={t("같은 프로필의 다른 화면에서도 검토 및 조작 허용")}
                  disabled={saving}
                  checked={sharedReview}
                  change={setSharedReview}
                />
              </fieldset>
            )}
            {feedback?.error && (
              <Diagnostic
                mode={advanced ? "advanced" : "native"}
                step={1}
                code={feedback.code ?? "host"}
              />
            )}
            {feedback && (
              <small role={feedback.error ? "alert" : "status"}>
                {feedback.text}
              </small>
            )}
          </div>
        )}
        {run &&
          (active || advanced || (!!run.transferred && !feedback)) &&
          !record &&
          !problem && (
            <Controls
              key={run.active ? "live:" + run.runId : "end"}
              loadLists={loadLists}
              run={run}
              queue={queue}
              sessionId={sessionId}
            />
          )}
        {problem ? (
          <main role="alert">
            {problem} <button onClick={() => open()}>{t("다시 확인")}</button>
          </main>
        ) : record ? (
          <Restore
            key={record.revision}
            id={sessionId}
            record={record}
            queue={queue}
            refresh={async (message) => {
              await open();
              if (typeof message === "string") fail(message);
            }}
            setSaving={setSaving}
          />
        ) : data ? (
          <StableEditor
            sessionId={sessionId}
            {...data}
            dirty={dirty}
            save={save}
            preferences={preferences}
            busy={saving}
            active={active || !!receipt}
            advanced={advanced}
            waiting={waiting}
            start={start}
          />
        ) : (
          <main>{t("불러오는 중…")}</main>
        )}
      </dialog>
    </>
  );
}
const styles = `
.pq-changes{display:grid;gap:8px;overflow-wrap:anywhere;text-align:start;padding:10px 0;line-height:1.55}
.pq-changes>div{display:flex;align-items:center;gap:4px 12px;flex-wrap:wrap;padding:6px 0}
.pq-changes>div strong{flex-basis:100%}
.pq-changes small{color:var(--pq-quiet)}
.pq-window .pq-auto{display:flex;align-items:center;gap:8px;margin:6px 8px 0;font-size:var(--pq-fs-sm);line-height:1.5;overflow-wrap:anywhere}
.pq-window .pq-mode{padding:0 18px 14px;line-height:1.55}
.pq-window .pq-mode .pq-mode-choice{gap:4px}
.pq-window .pq-mode-choice button{min-height:34px;border-radius:7px;padding:6px 14px;font-weight:600}
.pq-window .pq-mode-choice small{margin-inline-start:12px;font-size:13px}
.pq-window .pq-mode .pq-options{display:grid;grid-template-columns:minmax(0,1fr);border:0;margin:12px 0 0;padding:0;gap:6px}
.pq-window .pq-options legend{float:left;grid-row:1/4;align-self:start;padding:2px 16px 0 0;color:var(--pq-quiet);font-size:var(--pq-fs-xs);font-weight:600}
.pq-window .pq-mode .pq-options .pq-auto{margin:0;align-items:baseline;cursor:pointer;color:var(--pq-mid);gap:9px}
.pq-window .pq-options .pq-auto input{width:15px;height:15px;flex:none;align-self:start;margin-top:2px}
.pq-window .pq-options label:has(:checked) span{color:var(--pq-fg);font-weight:600}
@container(min-width:620px){.pq-window .pq-mode .pq-options{grid-template-columns:auto minmax(0,1fr)}}
@container(max-width:619px){.pq-window .pq-mode-choice small{width:100%;margin:4px 0 0}.pq-window .pq-options legend{float:none;grid-row:auto;margin-bottom:5px}}
.pq-mode>div{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.pq-window .pq-mode button{border:0;background:transparent;color:var(--pq-quiet)}
.pq-window .pq-mode button[aria-pressed=true]{background:var(--pq-tint);color:var(--pq-blue);font-weight:600}
.pq-mode small{margin-inline-start:6px;overflow-wrap:anywhere}
.pq-mode [role=alert]{color:var(--pq-danger)}
.pq-window .pq-results{max-height:22vh;overflow:auto}
.pq-window .pq-picker{width:min(480px,78vw);border:0;border-radius:var(--pq-radius-md);background:var(--pq-bg);color:var(--pq-fg);padding:var(--pq-sp-4)}
.pq-window .pq-picker::backdrop{background:var(--pq-picker-backdrop)}
.pq-window .pq-picker [role=listbox]{display:block;max-height:40vh;overflow:auto;margin-top:var(--pq-sp-2)}
.pq-window .pq-picker [role=option]{display:block;text-align:left;width:100%;margin:2px 0;background:transparent}
.pq-window .pq-picker [aria-selected=true]{background:var(--pq-tint);color:var(--pq-blue);font-weight:600}
.pq-window .pq-picker-head{display:flex;align-items:center;justify-content:space-between;gap:var(--pq-sp-2);margin-bottom:var(--pq-sp-2)}
.pq-window .pq-picker-pager{display:flex;align-items:center;justify-content:flex-start;gap:var(--pq-sp-2);margin-top:var(--pq-sp-2);font-variant-numeric:tabular-nums}
.pq-window .pq-target{overflow-wrap:anywhere}
.pq-window{margin:auto;border:0;background:var(--pq-bg);color:var(--pq-fg);color-scheme:light dark;border-radius:var(--pq-radius-lg);width:min(680px,94vw);max-height:85vh;padding:0;font:var(--pq-fs-md)/var(--pq-lh) var(--pq-font);box-shadow:none}
.pq-window[open]{display:flex;flex-direction:column}
.pq-window .pq-run{max-height:48vh;overflow:auto;flex-shrink:0;background:var(--pq-bg)}
.pq-run p{white-space:pre-wrap;overflow-wrap:anywhere}
.pq-run progress{accent-color:var(--pq-primary);margin:6px 0}
.pq-window::backdrop{background:var(--pq-backdrop)}
.pq-window :is(input,textarea,button,select){font:inherit;border-radius:var(--pq-radius-sm);padding:6px 10px}
.pq-window :is(input,textarea,progress){display:block;width:100%;box-sizing:border-box}
.pq-window input[type=number]{display:inline;width:78px}
.pq-window select{min-width:0;max-width:100%;flex:1;margin:6px 0;color:var(--pq-fg)}
.pq-window select,.pq-window select option{color-scheme:inherit;background-color:Canvas;color:CanvasText}
.pq-window select option:disabled{color:GrayText}
@supports (appearance:base-select) and selector(::picker(select)){
  .pq-window select,.pq-window select::picker(select){appearance:base-select}
  .pq-window select::picker(select){color-scheme:inherit;background:Canvas;color:CanvasText;border:1px solid var(--pq-line-strong);border-radius:var(--pq-radius-lg);padding:4px;max-width:90vw;max-height:50vh;overflow:auto;box-shadow:none}
  .pq-window select option{padding:6px 10px;border-radius:6px;white-space:normal;overflow-wrap:anywhere}
  .pq-window select option:enabled:is(:hover,:focus-visible){background:var(--pq-btn-hover)}
  .pq-window select option:enabled:checked{background:Highlight;color:HighlightText}
}
.pq-window select.pq-language{flex:0 1 auto;max-width:14em}
.pq-window input[type=checkbox]{display:inline;width:auto;accent-color:var(--pq-primary);margin:0}
.pq-window textarea:read-only{background:var(--pq-faint)}
.pq-window textarea{resize:vertical;margin:var(--pq-sp-2) 0}
.pq-window li{white-space:pre-wrap;overflow-wrap:anywhere;list-style:decimal;margin:0 0 10px 24px}
`;
export const inject = ["slots", "sessions", "locale"];
export function apply(ctx) {
  const hostLanguage = () =>
    ctx.locale?.getLocale?.()?.active || navigator.language || "en";
  setLanguage(readPreference() || hostLanguage());
  if (
    typeof ctx.slots?.inject !== "function" ||
    typeof ctx.slots?.register !== "function" ||
    typeof ctx.sessions?.retain !== "function"
  )
    throw Error(t("DSH 입력 슬롯과 세션 계약이 필요합니다."));
  const draft = { current: null };
  ctx.slots.inject("settings.section", () =>
    ctx.slots.register(
      {
        name: "settings.section",
        id: "prompt-queue",
        order: 93,
        label: () => "Prompt Queue",
        inject: () => ({ hostLanguage, draft }),
      },
      Settings,
    ),
  );
  const queue = remoteQueue(request, submissions);
  ctx.effect(() => () => queue.dispose());
  ctx.slots.inject("conversation.input.right", () =>
    ctx.slots.register(
      { name: "conversation.input.right", id: "prompt-queue" },
      ({ sessionId }) => (
        <Composer
          key={sessionId}
          queue={queue}
          sessions={ctx.sessions}
          sessionId={sessionId}
          hostLanguage={hostLanguage}
        />
      ),
    ),
  );
}
