import { Reserve } from "./reserve.jsx";
import { admission } from "./execution.js";
import { useState, useMemo, useRef, useEffect } from "react";
import { createCatalog } from "./catalog.js";
import { resolvePreset } from "./library.js";
import { compilePlan, describePlan } from "./presets.js";
import { RunInputs } from "./run-inputs.jsx";
import { summary } from "./progress.js";
import { t } from "./i18n.js";

export function AppendDialog({ run, loadLists, id, queue, close }) {
  const dialog = useRef(null);
  const [catalog, setCatalog] = useState(null);
  const [selected, select] = useState("");
  const [error, fail] = useState("");
  const [input, ask] = useState(false);
  const [preview, show] = useState(null);
  const [adding, setAdding] = useState(false);
  const [multi, setMulti] = useState(false);
  const [added, setAdded] = useState(0);
  const [firstName] = useState(run.name);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    let alive = true;
    loadLists()
      .then(({ initialDoc }) => {
        if (!alive) return;
        const data = createCatalog()(initialDoc);
        const choices = [...data.entries.values()];
        if (!choices.length) return fail(t("목록이 없습니다."));
        select(
          (choices.find((e) => e.preset.name === firstName) ?? choices[0])
            .preset.id,
        );
        setCatalog(data);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
      el.close();
    };
  }, [loadLists, firstName]);
  const choice = useMemo(() => {
    if (!catalog) return null;
    try {
      const plan = resolvePreset(
        catalog.entries.get(selected).preset,
        catalog.library,
        catalog.list,
      );
      return { plan, outline: describePlan(plan, { session: id }) };
    } catch (e) {
      return { error: e.message };
    }
  }, [catalog, selected, id]);
  const plan = preview ?? choice?.outline;
  const {
    count: needed,
    shortage,
    detail,
  } = admission(plan, true, run.pending.length, run.free);
  async function add() {
    if (plan.inputKeys) return ask(true);
    setAdding(true);
    const accepted = await queue.append(id, plan);
    setAdding(false);
    if (!accepted)
      return fail(queue.get(id)?.notice || t("전송할 수 없는 상태입니다."));
    fail("");
    setAdded((n) => n + 1);
    show(null);
  }
  return (
    <dialog
      className="pq-picker pq-append"
      ref={dialog}
      aria-label={t("대기열에 추가")}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div className="pq-picker-head">
        <strong>{t("대기열에 추가")}</strong>
        <button onClick={close}>{t("닫기")}</button>
      </div>
      {input ? (
        <RunInputs
          name={plan.name}
          keys={plan.inputKeys}
          cancel={() => {
            ask(false);
            setMulti(false);
          }}
          prepare={(values) => {
            show(compilePlan(choice.plan, { session: id, values }));
            ask(false);
          }}
        />
      ) : multi ? (
        <Reserve
          id={id}
          queue={queue}
          plan={plan}
          back={() => setMulti(false)}
        />
      ) : catalog ? (
        <>
          <label>
            {t("저장된 목록 또는 조합")}
            <select
              disabled={adding}
              value={selected}
              onChange={(e) => {
                select(e.target.value);
                show(null);
                fail("");
                setAdded(0);
              }}
            >
              {[false, true].map((combo) => (
                <optgroup
                  key={String(combo)}
                  label={combo ? t("조합") : t("목록")}
                >
                  {[...catalog.entries.values()]
                    .filter((x) => !!x.preset.parts === combo)
                    .map(({ preset, count }) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name} · {count}
                        {t("턴")}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <progress
            aria-label={t("대기 ")}
            max={Math.max(1, run.pending.length + run.free)}
            value={run.pending.length}
          />
          <p aria-live="polite">
            {t("대기 {}턴 · 추가 가능 {}턴", run.pending.length, run.free)}
          </p>
          {plan && <small>{summary(plan.items)}</small>}
          {preview && (
            <ol>
              {preview.items.map((x, i) => (
                <li key={i}>{x.text}</li>
              ))}
            </ol>
          )}
          {added > 0 && <p role="status">{t("{}회 추가했습니다.", added)}</p>}
          {(shortage || error || choice.error) && (
            <p role="alert">{shortage ? detail : error || choice.error}</p>
          )}
          <div className="pq-actions">
            <button
              disabled={adding || !plan}
              onClick={() => {
                setMulti(true);
                if (plan.inputKeys) ask(true);
              }}
            >
              {t("여러 대화에 예약")}
            </button>
            {preview && <button onClick={() => show(null)}>{t("취소")}</button>}
            <button
              className="start"
              disabled={adding || !plan || shortage || !run.canAppend}
              onClick={add}
            >
              {plan?.inputKeys ? t("실행 입력") : t("{}턴 추가", needed ?? 0)}
            </button>
          </div>
        </>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <p>{t("불러오는 중…")}</p>
      )}
    </dialog>
  );
}
