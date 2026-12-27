import { admission } from "./execution.js";
import { DeleteButton } from "./delete-button.jsx";
import { currentLanguage, t } from "./i18n.js";
import { MAX_TURNS } from "./wire.js";
import { Quick, Icon, StepList, TurnTrack, turnRanges } from "./navigation.jsx";
import { Finder, SourceButton } from "./finder.jsx";
import { createCatalog, createPlanSelector } from "./catalog.js";
import { Gates } from "./gates.jsx";
import { summary } from "./progress.js";
import { Conflicts } from "./conflicts.jsx";
import { compare } from "./merge.js";
import { ReviewChanges } from "./changes.jsx";
import { Parts, Transfer, ImportReview, StructureForm } from "./workflows.jsx";
import { useState, useRef, useMemo, useEffect, useCallback } from "react";
import { RunInputs } from "./run-inputs.jsx";
import { compilePlan } from "./presets.js";
import { move, removeSource, resolvePreset, validate } from "./library.js";
import { beginEdits, editDocument, navigate, saveEdits, travel } from "./edits.js";
import { Impact } from "./impact-panel.jsx";
import { sourceUsage, independentRow, detachDraft } from "./impact.js";

const blank = () => ({ rowId: crypto.randomUUID(), text: "", repeat: 1 });
const replace = (rows, i, row) => rows.map((old, j) => (j === i ? row : old));
function SourceEditor({
  doc,
  source,
  base,
  library,
  list,
  preset,
  index,
  session,
  update,
  back,
}) {
  const [replacement, setReplacement] = useState("");
  const saved = base.library.find((s) => s.id === source.id);
  const usage = useMemo(
    () => sourceUsage(doc.list, doc.combos, source.id),
    [doc.list, doc.combos, source.id],
  );
  const used = usage.entries;
  const linked = doc.combos.filter((p) =>
    p.parts.some((part) => part.ref === source.id),
  );
  function detach() {
    if (
      saved &&
      saved.text !== source.text &&
      !confirm(
        t(
          "편집한 본문을 이 행에 복사하고 공유 본문은 마지막 저장 상태로 되돌릴까요?",
        ),
      )
    )
      return;
    update(detachDraft(doc, preset, index, source, saved), { sourceId: null });
  }
  function change(patch) {
    update({
      ...doc,
      library: doc.library.map((x) =>
        x === source ? { ...source, ...patch } : x,
      ),
    });
  }
  function remove() {
    if (
      !confirm(
        !used.length
          ? t("이 프롬프트를 삭제할까요?")
          : t("원문을 삭제하고 연결된 행을 ") +
              (replacement
                ? t("다른 원문으로 교체")
                : t("독립 사본으로 분리")) +
              t("할까요?"),
      )
    )
      return;
    update(removeSource(doc, source.id, replacement));
  }
  return (
    <>
      <div className="pq-source-header">
        <strong>
          {!saved && !used.length ? t("새 프롬프트") : t("공유 원문 편집")}
        </strong>
        <button onClick={back}>{t("목록으로")}</button>
      </div>
      <input
        placeholder={t("프롬프트 이름")}
        aria-label={t("원문 이름")}
        value={source.title}
        onChange={(e) => change({ title: e.target.value })}
      />
      <textarea
        placeholder={t("프롬프트")}
        aria-label={t("공유 원문")}
        rows={9}
        value={source.text}
        onChange={(e) => change({ text: e.target.value })}
      />
      <Impact {...{ usage, library, list, source, saved, session }} />
      <div className="pq-source-actions">
        {preset?.rows?.[index]?.ref === source.id && (
          <button onClick={detach} disabled={!source.text.trim()}>
            {t("사본으로 분리")}
          </button>
        )}
        {linked.length > 0 && (
          <p>
            {t("사용 중인 조합 ·")} {linked.map((p) => p.name).join(", ")}.{" "}
            {t("삭제하려면 연결을 해제하거나 대체 프롬프트를 선택하세요.")}
          </p>
        )}
        {!!used.length && (
          <SourceButton
            label={t("삭제 시 처리")}
            sources={doc.library}
            exclude={source.id}
            empty={linked.length ? undefined : t("독립 사본으로 유지")}
            choose={setReplacement}
          >
            {doc.library.find((x) => x.id === replacement)?.title ??
              (linked.length
                ? t("대체 프롬프트 선택")
                : t("독립 사본으로 유지"))}
          </SourceButton>
        )}
        <button
          className="pq-danger"
          disabled={
            !replacement &&
            (linked.length > 0 || (!!used.length && !source.text.trim()))
          }
          onClick={remove}
        >
          {t("프롬프트 삭제")}
        </button>
      </div>
    </>
  );
}

function Row({ row, i, rows, setRows, library, sources, editSource, promote }) {
  const source = library.get(row.ref);
  function patch(value) {
    setRows(replace(rows, i, { ...row, ...value }));
  }
  function link(ref) {
    const props = {
      rowId: row.rowId,
      earlyStop: row.earlyStop,
      variables: row.variables,
      inputs: row.inputs,
      repeat: row.repeat,
      enabled: row.enabled ?? true,
    };
    setRows(
      replace(
        rows,
        i,
        ref ? { ...props, ref } : independentRow(row, source.text),
      ),
    );
  }
  const showEarlyStop = row.repeat >= 3 && row.repeat <= 5;
  const hasNotes = !!(source || row.inputs || row.variables || showEarlyStop);
  return (
    <section className="pq-inspect">
      <div className="pq-inspect-source">
        <SourceButton
          label={i + 1 + t("번 원문")}
          sources={sources}
          empty={source ? t("사본으로 분리") : undefined}
          choose={(ref) => {
            if (
              !source &&
              row.text.trim() &&
              !confirm(t("입력한 본문을 선택한 원문으로 교체할까요?"))
            )
              return;
            link(ref);
          }}
        >
          {source?.title ?? t("원문 연결")}
        </SourceButton>
        {source ? (
          <button onClick={() => editSource(source.id)}>
            {t("공유 원문 편집")}
          </button>
        ) : (
          <button disabled={!row.text.trim()} onClick={promote}>
            {t("원문 등록")}
          </button>
        )}
      </div>
      {hasNotes && (
        <div className="pq-row-notes">
          {source && (
            <small>
              {t("공유 원문을 편집하면 연결된 모든 목록에 반영됩니다.")}
            </small>
          )}
          {row.inputs && (
            <small>
              {t(
                "본문에 {{input.place}}처럼 입력하세요. 같은 이름은 목록과 조합 전체에서 값을 공유합니다.",
              )}
            </small>
          )}
          {row.variables && (
            <small>
              {t(
                "변수 사용 시 {{step}}은 원래 목록의 행 번호, {{repeat_index}}는 행 안의 반복 번호입니다. 둘 다 1부터 시작합니다.",
              )}
            </small>
          )}
          {showEarlyStop && (
            <small>
              {t(
                "최종 응답에서 연속 두 번 미발견이면 이 행의 남은 반복을 건너뜁니다.",
              )}
            </small>
          )}
        </div>
      )}
      <textarea
        aria-label={i + 1 + t("번 프롬프트")}
        readOnly={!!source}
        value={source?.text ?? row.text}
        rows={7}
        onChange={(e) => patch({ text: e.target.value })}
      />
      <div className="pq-inspect-controls">
        <div className="pq-inspect-flags">
          <label>
            <input
              type="checkbox"
              checked={row.enabled !== false}
              onChange={(e) => patch({ enabled: e.target.checked })}
            />{" "}
            {i + 1}
            {t("번 사용")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!row.variables}
              onChange={(e) => patch({ variables: e.target.checked })}
            />{" "}
            {t("변수 사용")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!row.inputs}
              onChange={(e) => patch({ inputs: e.target.checked || undefined })}
            />{" "}
            {t("실행 입력")}
          </label>
          <label>
            {t("반복")}{" "}
            <input
              type="number"
              min="1"
              max={MAX_TURNS}
              value={row.repeat || ""}
              onChange={(e) => {
                const repeat = Number(e.target.value);
                patch({
                  repeat,
                  earlyStop: !!row.earlyStop && repeat >= 3 && repeat <= 5,
                });
              }}
            />
          </label>
          {showEarlyStop && (
            <label>
              <input
                type="checkbox"
                checked={!!row.earlyStop}
                onChange={(e) => patch({ earlyStop: e.target.checked })}
              />{" "}
              {t("연속 2회 미발견 시 종료")}
            </label>
          )}
        </div>
        <div className="pq-inspect-actions">
          {[-1, 1].map((delta) => (
            <button
              key={delta}
              aria-label={
                i + 1 + t("번 ") + (delta < 0 ? t("위로") : t("아래로"))
              }
              disabled={!rows[i + delta]}
              onClick={() => setRows(move(rows, i, delta))}
            >
              {delta < 0 ? t("위로") : t("아래로")}
            </button>
          ))}
          <button
            disabled={rows.length >= 100}
            onClick={() =>
              setRows(
                rows.toSpliced(i + 1, 0, {
                  ...row,
                  rowId: crypto.randomUUID(),
                }),
              )
            }
          >
            {t("행 복제")}
          </button>
          <button
            className="pq-danger"
            disabled={rows.length === 1}
            onClick={() => setRows(rows.toSpliced(i, 1))}
          >
            {t("삭제")}
          </button>
        </div>
      </div>
    </section>
  );
}

export function Editor({
  sessionId,
  initialDoc,
  initialPrefs,
  preferences,
  writable,
  save,
  start,
  advanced,
  waiting,
  active,
  dirty,
  busy,
  draft,
}) {
  const [edits, setEdits] = useState(() =>
    beginEdits(
      draft?.current?.base ?? initialDoc,
      draft?.current?.doc ?? initialDoc,
    ),
  );
  const {
    base,
    current: { doc, id, sourceId },
  } = edits;
  const previewFields = useRef([]);
  const typing = useRef(null);
  const [diff, setDiff] = useState(null);
  const [managing, manage] = useState(!start || !id);
  const [reviews, setReviews] = useState(
    /** @type {number[] | undefined} */ (undefined),
  );
  function toggleReview(i) {
    const indices = items.flatMap((item, j) => (item.review ? [j] : []));
    setReviews(
      indices.includes(i) ? indices.filter((j) => j !== i) : [...indices, i],
    );
  }
  const [preview, show] = useState(null);
  const [inputKeys, ask] = useState(null);
  const [message, setMessage] = useState("");
  const [toasts, setToasts] = useState([]);
  const toastSeq = useRef(0);
  const toastTimers = useRef(new Map());
  useEffect(
    () => () => {
      for (const timer of toastTimers.current.values()) clearTimeout(timer);
      toastTimers.current.clear();
    },
    [],
  );
  const say = useCallback((text, tone) => {
    setMessage(text);
    if (!text) return;
    const resolvedTone =
      tone ??
      (text === t("DSH 프로필에 저장했습니다.") ||
      text === t("목록을 추가했습니다. 저장하면 프로필에 반영됩니다.")
        ? "success"
        : text === t("내 초안이 유지됩니다.")
          ? "info"
          : text === t("목록을 먼저 저장하세요.") ||
              text === t("목록이 변경되었습니다. 파일을 다시 선택하세요.")
            ? "warn"
            : "error");
    setToasts((prev) => {
      const existing = prev.find((item) => item.text === text);
      if (existing) {
        clearTimeout(toastTimers.current.get(existing.id));
        const timer = setTimeout(() => {
          toastTimers.current.delete(existing.id);
          setToasts((cur) => cur.filter((x) => x.id !== existing.id));
        }, 4000);
        toastTimers.current.set(existing.id, timer);
        return prev.map((item) =>
          item.id === existing.id ? { ...item, tone: resolvedTone } : item,
        );
      }
      const nextId = ++toastSeq.current;
      const timer = setTimeout(() => {
        toastTimers.current.delete(nextId);
        setToasts((cur) => cur.filter((x) => x.id !== nextId));
      }, 4000);
      toastTimers.current.set(nextId, timer);
      const next = [...prev, { id: nextId, text, tone: resolvedTone }];
      while (next.length > 3) {
        const dropped = next.shift();
        clearTimeout(toastTimers.current.get(dropped.id));
        toastTimers.current.delete(dropped.id);
      }
      return next;
    });
  }, []);
  const toastNode = toasts.length > 0 && (
    <div className="pq-toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((item) => (
        <div
          key={item.id}
          className="pq-toast"
          data-tone={item.tone}
          role={item.tone === "error" ? "alert" : "status"}
        >
          {item.text}
        </div>
      ))}
    </div>
  );

  const [incoming, setIncoming] = useState(null);
  const latest = useRef(doc);
  latest.current = doc;
  const catalog = useMemo(createCatalog, []);
  const selectedPlan = useMemo(createPlanSelector, []);
  const {
    entries,
    library,
    list: listMap,
  } = useMemo(() => catalog(doc), [catalog, doc]);
  const [prefs, setPrefs] = useState(initialPrefs);
  const [pinning, setPinning] = useState(false);
  const requests = useRef(Promise.resolve());
  const saved = (id) =>
    base.list.some((p) => p.id === id) || base.combos.some((p) => p.id === id);
  function preference(action, id) {
    if (!saved(id)) {
      say(t("목록을 먼저 저장하세요."));
      return;
    }
    if (action !== "recent") setPinning(true);
    requests.current = requests.current
      .then(() => preferences(action, id))
      .then(setPrefs)
      .catch(() => say(t("고정 및 최근 실행 정보를 저장하지 못했습니다.")))
      .finally(() => {
        if (action !== "recent") setPinning(false);
      });
  }
  const all = [...doc.list, ...doc.combos];
  const preset = all.find((p) => p.id === id);
  const group = preset?.parts ? "combos" : "list";

  const users = doc.combos.filter((x) => x.parts.includes(id));
  if (diff)
    return (
      <>
        <Conflicts
          key={diff.latest.revision}
          diff={diff}
          sessionId={sessionId}
          busy={busy}
          error={message}
          cancel={() => {
            setDiff(null);
            say(t("내 초안이 유지됩니다."));
          }}
          submit={(next) => persist(next, diff.latest)}
        />
        {toastNode}
      </>
    );
  function acceptImport(next, result = incoming) {
    update(result.merged, { id: next, rowId: null, sourceId: null });
    setIncoming(null);
    say(t("목록을 추가했습니다. 저장하면 프로필에 반영됩니다."));
  }
  if (incoming?.structure)
    return (
      <StructureForm
        doc={doc}
        structure={incoming.structure}
        sessionId={sessionId}
        accept={acceptImport}
        cancel={() => setIncoming(null)}
      />
    );
  if (incoming)
    return (
      <ImportReview
        sessionId={sessionId}
        incoming={incoming}
        cancel={() => setIncoming(null)}
        accept={acceptImport}
      />
    );

  function applyEdits(next) {
    dirty.current = next.current.doc !== next.base;
    if (draft)
      draft.current = dirty.current
        ? { doc: next.current.doc, base: next.base }
        : null;
    setEdits(next);
    say("");
    show(null);
    setReviews(undefined);
  }
  function update(next, target) {
    applyEdits(editDocument(edits, next, target, typing.current));
  }
  function focusRow(rowId) {
    setEdits(navigate(edits, { rowId }));
  }
  function editSource(sourceId) {
    setEdits(navigate(edits, { sourceId }));
  }
  function select(id) {
    applyEdits(navigate(edits, { id, rowId: null, sourceId: null }));
  }
  function change(patch, target) {
    update(
      {
        ...doc,
        [group]: doc[group].map((p) => (p === preset ? { ...p, ...patch } : p)),
      },
      target,
    );
  }
  function addPrompt() {
    const source = { id: crypto.randomUUID(), title: "", text: "" };
    update(
      { ...doc, library: [source, ...doc.library] },
      { sourceId: source.id, rowId: null },
    );
  }
  function add(copy, combo = false) {
    const id = crypto.randomUUID();
    const useParts = copy ? !!preset.parts : combo;
    const field = useParts ? "combos" : "list";
    let name = copy
      ? preset.name + t(" 사본")
      : combo
        ? t("새 조합")
        : t("새 목록");
    while (all.some((p) => p.name === name)) name += t(" 사본");
    const content = useParts
      ? {
          partIds: copy ? preset.partIds : [],
          parts: copy ? preset.parts : [],
        }
      : { rows: copy ? preset.rows : [blank()] };
    update(
      {
        ...doc,
        [field]: [
          ...doc[field],
          { id, name, gates: copy ? preset.gates : undefined, ...content },
        ],
      },
      { id, rowId: !useParts && !copy ? content.rows[0].rowId : null },
    );
  }
  function promote(i) {
    const ref = crypto.randomUUID();
    const { text, ...rest } = preset.rows[i];
    const rows = replace(preset.rows, i, { ...rest, ref });
    update(
      {
        ...doc,
        library: [
          ...doc.library,
          { id: ref, title: preset.name + " · " + (i + 1), text },
        ],
        list: doc.list.map((p) => (p === preset ? { ...p, rows } : p)),
      },
      { sourceId: ref },
    );
  }
  async function persist(next = doc, original = base) {
    try {
      validate(next);
      const saved = await saveEdits(save, next, draft, diff ? { id } : edits.current);
      if (!saved) return;
      applyEdits(saved);
      setDiff(null);
      say(t("DSH 프로필에 저장했습니다."));
    } catch (e) {
      if (e.latest) {
        setDiff(compare(original, next, e.latest));
        dirty.current = true;
        say("");
      } else say(e.message);
    }
  }
  let items = [],
    error,
    plan;
  if (inputKeys)
    return (
      <RunInputs
        name={preset.name}
        keys={inputKeys}
        cancel={() => ask(null)}
        prepare={(values) => {
          const final = compilePlan(resolvePreset(preset, library, listMap), {
            session: sessionId,
            reviews,
            values,
          });
          ask(null);
          show(final.items);
        }}
      />
    );
  async function launch(runPlan, key) {
    if (runPlan.inputKeys) return ask(runPlan.inputKeys);
    const accepted = await start(
      runPlan,
      saved(key) && writable ? () => preference("recent", key) : undefined,
    );
    if (!accepted) return;
    setReviews(undefined);
    show(null);
  }
  if (preset && !managing && !preview && !sourceId)
    return (
      <>
        <Quick
          entries={entries}
          prefs={prefs}
          id={id}
          active={active || busy}
          advanced={advanced}
          waiting={waiting}
          planFor={(entry) => selectedPlan(entry, library, listMap, sessionId)}
          activate={(key, action) => {
            select(key);
            if (action === "lists") {
              manage(true);
              return;
            }
            try {
              const chosen = selectedPlan(
                entries.get(key),
                library,
                listMap,
                sessionId,
              );
              if (chosen.inputKeys) ask(chosen.inputKeys);
              else if (action === "preview") show(chosen.items);
              else launch(chosen, key);
            } catch (e) {
              say(e.message);
            }
          }}
        />
        {(!writable || dirty.current) && (
          <small className="pq-footer-status" role="status">
            {!writable
              ? t("저장소를 열 수 없어 기본 목록만 불러왔습니다.")
              : t(
                  "저장하지 않은 변경이 있습니다. 저장하면 모든 목록에 반영됩니다.",
                )}
          </small>
        )}
        {toastNode}
      </>
    );
  if (preset)
    try {
      plan = selectedPlan(
        entries.get(id),
        library,
        listMap,
        sessionId,
        reviews,
        preview,
      );
      items = plan.items;
    } catch (e) {
      error = e.message;
    }
  const info = admission(plan, advanced, waiting);
  const pinned = prefs?.pinned?.includes(id);
  const index = edits.current.rowIndex;
  const selected = preset?.rows?.[index];
  const addButton = preset && !preset.parts && (
    <button
      className="pq-link"
      disabled={preset.rows.length >= 100}
      onClick={() => {
        const newRow = blank();
        change({ rows: [...preset.rows, newRow] }, { rowId: newRow.rowId });
      }}
    >
      {t("＋ 프롬프트")}
    </button>
  );
  function appendPart(part) {
    change({
      parts: [...preset.parts, part],
      partIds: [...preset.partIds, crypto.randomUUID()],
    });
  }
  const count = (p) => entries.get(p.id)?.count ?? "—";
  return (
    <>
      <main
        className={
          sourceId ? "pq-source" : preview ? "pq-preview" : "pq-manager"
        }
        key={sourceId ?? (preview ? "preview" : id)}
        inert={busy || undefined}
        onFocusCapture={(event) => {
          typing.current = event.target.matches(
            "textarea,input:not([type]),input[type=text],input[type=number]",
          )
            ? Symbol()
            : null;
        }}
        onBlurCapture={() => {
          typing.current = null;
        }}
      >
        {sourceId ? (
          <SourceEditor
            key={sourceId}
            doc={doc}
            source={library.get(sourceId)}
            base={base}
            library={library}
            list={listMap}
            session={sessionId}
            preset={preset}
            index={index}
            update={update}
            back={() => editSource(null)}
          />
        ) : preview ? (
          <>
            <strong>
              {start ? t("이번 실행만 편집 ·") : t("미리보기")} {preview.length}
              {t("턴")}
            </strong>
            {plan && (
              <small>
                {t("실행 저장 예상 상한 ·")}{" "}
                {plan.bytes.toLocaleString(currentLanguage())}
                {t("바이트 / 8 MiB")}
              </small>
            )}
            <p>
              {start &&
                t(
                  "저장된 원문은 유지됩니다. 편집 화면으로 돌아가면 임시 변경이 사라집니다.",
                )}
            </p>
            {preview.length > 6 && (
              <TurnTrack
                ranges={turnRanges(preview, 6)}
                jump={(_, start) => previewFields.current[start - 1]?.focus()}
              />
            )}
            {preview.map(({ text, group, origin, detached }, i) => (
              <section key={i}>
                {i + 1}
                {t("번 · 목록")} {origin.part} / {origin.row}
                {t("행 /")} {origin.iteration}
                {t("회차")}{" "}
                {group
                  ? t("· 조건부 반복")
                  : detached
                    ? t("· 수정으로 조건부 반복 제외")
                    : ""}
                <textarea
                  aria-label={i + 1 + t("번 프롬프트")}
                  ref={(el) => {
                    previewFields.current[i] = el;
                  }}
                  rows={3}
                  readOnly={!start}
                  value={text}
                  onChange={(e) =>
                    show(
                      replace(preview, i, {
                        ...preview[i],
                        group: undefined,
                        text: e.target.value,
                        origin,
                        detached: !!(group || detached),
                      }),
                    )
                  }
                />
                {start && i < preview.length - 1 && (
                  <label>
                    <input
                      type="checkbox"
                      checked={reviews?.includes(i) ?? !!preview[i].review}
                      disabled={!!error}
                      onChange={() => toggleReview(i)}
                    />{" "}
                    {i + 1}
                    {t("턴 후 검토")} {preview[i].reviewName}
                  </label>
                )}
              </section>
            ))}
          </>
        ) : (
          <article className={"pq-workspace" + (selected ? " pq-detail" : "")}>
            <aside className="pq-side">
              {selected ? (
                <>
                  <button className="pq-link" onClick={() => focusRow(null)}>
                    <Icon name="back" />
                    {t("목록으로")}
                  </button>
                  <strong>{preset.name}</strong>
                  <StepList
                    preset={preset}
                    library={library}
                    selected={selected.rowId}
                    choose={focusRow}
                  />
                  {addButton}
                </>
              ) : (
                <>
                  <div className="pq-create-actions">
                    <button className="pq-create" onClick={addPrompt}>
                      {t("＋ 새 프롬프트")}
                    </button>
                    <button className="pq-link" onClick={() => add(false)}>
                      {t("＋ 새 목록")}
                    </button>
                    <button
                      className="pq-link"
                      onClick={() => add(false, true)}
                    >
                      {t("＋ 새 조합")}
                    </button>
                    <SourceButton
                      label={t("프롬프트 보관함")}
                      sources={doc.library}
                      choose={editSource}
                    >
                      {t("프롬프트 보관함")} · {library.size}
                    </SourceButton>
                  </div>
                  <Finder
                    link={
                      preset?.parts && preset.parts.length < MAX_TURNS
                        ? appendPart
                        : null
                    }
                    entries={entries}
                    preset={preset}
                    select={select}
                    prefs={prefs}
                  />
                  <DeleteButton doc={doc} update={update} />
                  <Transfer
                    sessionId={sessionId}
                    doc={doc}
                    id={id}
                    say={say}
                    stage={(result, base) => {
                      if (latest.current !== base)
                        return say(
                          t("목록이 변경되었습니다. 파일을 다시 선택하세요."),
                        );
                      setIncoming(result);
                    }}
                  />
                </>
              )}
            </aside>
            <article className="pq-pane" key={selected?.rowId ?? "overview"}>
              {!preset ? (
                <>
                  <strong>{t("목록이 없습니다.")}</strong>
                  <p>
                    {t(
                      "새 목록이나 조합을 만들거나 JSON에서 기본 목록을 추가하세요.",
                    )}
                  </p>
                </>
              ) : (
                <>
                  <div className="pq-title">
                    <input
                      aria-label={t("목록 이름")}
                      placeholder={t("목록 이름")}
                      value={preset.name}
                      onChange={(e) => change({ name: e.target.value })}
                    />
                    {selected ? (
                      <strong>
                        {t("단계 편집")} · {index + 1} / {preset.rows.length}
                      </strong>
                    ) : (
                      <>
                        <button
                          className="pq-pin"
                          disabled={!writable || pinning}
                          onClick={() =>
                            preference(pinned ? "unpin" : "pin", preset.id)
                          }
                        >
                          {pinned ? t("고정 해제") : t("목록 고정")}
                        </button>
                        <DeleteButton
                          doc={doc}
                          preset={preset}
                          update={update}
                        />
                      </>
                    )}
                  </div>
                  {selected ? (
                    <Row
                      sources={doc.library}
                      key={selected.rowId}
                      row={selected}
                      i={index}
                      rows={preset.rows}
                      setRows={(rows) => change({ rows })}
                      library={library}
                      editSource={editSource}
                      promote={() => promote(index)}
                    />
                  ) : preset.parts ? (
                    <Parts
                      gates={preset.gates ?? []}
                      append={appendPart}
                      items={items}
                      partIds={preset.partIds}
                      parts={preset.parts}
                      list={doc.list}
                      sources={doc.library}
                      count={count}
                      change={change}
                    />
                  ) : (
                    <>
                      <StepList
                        preset={preset}
                        library={library}
                        choose={focusRow}
                      />
                      {addButton}
                    </>
                  )}
                  <Gates
                    preset={preset}
                    library={library}
                    list={listMap}
                    change={change}
                  />
                  {!selected && (
                    <section className="pq-tools">
                      <strong>
                        {preset.parts ? t("조합") : t("목록 설정")}
                      </strong>
                      {users.length > 0 && (
                        <p>
                          {t("사용 중인 조합 ·")}{" "}
                          {users.map((x) => x.name).join(", ")}{" "}
                        </p>
                      )}
                      <div>
                        <button onClick={() => add(true)}>
                          {preset.parts ? t("조합 복제") : t("목록 복제")}
                        </button>
                      </div>
                    </section>
                  )}
                </>
              )}
            </article>
          </article>
        )}
      </main>
      <footer>
        {!sourceId && items.length > 0 && (
          <div className="pq-readout">
            <small>{summary(items)}</small>
            {start && !preview && items.length > 1 && (
              <label>
                <input
                  type="checkbox"
                  checked={items[0].review}
                  onChange={() => toggleReview(0)}
                />{" "}
                {t("이번 실행만 첫 턴 후 검토")}
              </label>
            )}
          </div>
        )}
        {start && !sourceId && plan && info.detail && (
          <small
            className="pq-admission"
            role={info.blocked ? "alert" : "status"}
          >
            {info.detail}
          </small>
        )}
        {(error || !writable || dirty.current) && (
          <small className="pq-footer-status" role={error ? "alert" : "status"}>
            {error ||
              (!writable
                ? t("저장소를 열 수 없어 기본 목록만 불러왔습니다.")
                : t(
                    "저장하지 않은 변경이 있습니다. 저장하면 모든 목록에 반영됩니다.",
                  ))}
          </small>
        )}
        <div className="pq-actions">
          {preset && start && managing && !sourceId && (
            <button
              className="pq-link"
              onClick={() => {
                show(null);
                setReviews(undefined);
                manage(false);
              }}
            >
              <Icon name="back" />
              {t("빠른 실행")}
            </button>
          )}
          {!start && !sourceId && (
            <small>{t("저장 후 대화 입력창의 PQ에서 실행하세요.")}</small>
          )}
          {start && !sourceId && (
            <small className="pq-target" title={sessionId}>
              {t("현재 세션")} · {sessionId.slice(-8)}
            </small>
          )}
          {!preview && dirty.current && (
            <ReviewChanges
              base={base}
              doc={doc}
              session={sessionId}
              openSource={editSource}
            />
          )}
          {!preview && (
            <span className="pq-undo">
              <button
                aria-label={t("되돌리기")}
                title={t("되돌리기")}
                disabled={busy || !edits.past.length}
                onClick={() => applyEdits(travel(edits, "undo"))}
              >
                <Icon name="undo" />
              </button>
              <button
                aria-label={t("다시 적용")}
                title={t("다시 적용")}
                disabled={busy || !edits.future.length}
                onClick={() => applyEdits(travel(edits, "redo"))}
              >
                <Icon name="redo" />
              </button>
            </span>
          )}
          {!preview && (
            <button
              className={!start ? "start" : ""}
              disabled={!writable || busy}
              onClick={() => persist()}
            >
              {t("저장")}
            </button>
          )}
          {preset && !sourceId && (
            <>
              <button
                disabled={busy || (!preview && !!error)}
                onClick={() => {
                  say("");
                  if (!preview && plan.inputKeys) return ask(plan.inputKeys);
                  if (preview) setReviews(undefined);
                  show(preview ? null : plan.items);
                }}
              >
                {preview ? <Icon name="back" /> : null}
                {preview
                  ? managing
                    ? t("편집")
                    : t("빠른 실행")
                  : t("미리보기")}
              </button>
              {start && (
                <button
                  className="start"
                  disabled={busy || active || !!error || info.blocked}
                  onClick={() => launch(plan, id)}
                >
                  {info.label}
                </button>
              )}
            </>
          )}
        </div>
      </footer>
      {toastNode}
    </>
  );
}
