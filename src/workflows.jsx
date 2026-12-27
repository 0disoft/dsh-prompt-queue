import { turnRanges, TurnTrack } from "./navigation.jsx";
import { FillProgress } from "./run-inputs.jsx";
import { Changes } from "./changes.jsx";
import { SourceButton } from "./finder.jsx";
import { Notes } from "./notes.jsx";
import { t } from "./i18n.js";
import { useId, useState, useRef } from "react";
import { move, resolvePreset } from "./library.js";
import { describePlan } from "./presets.js";
import {
  encode,
  encodeStructure,
  exportCounts,
  completeStructure,
  prepareImport,
  stageExamples,
  limit,
} from "./transfer.js";
import { starterLists } from "./starter.js";

export function Parts({
  gates,
  append,
  items,
  parts,
  partIds,
  list,
  sources,
  change,
  count,
}) {
  const refs = useRef([]);
  const ranges = turnRanges(items);
  const byPart = new Map(ranges.map((r) => [r.part, r]));
  const ends = new Set(gates.filter((g) => g.partEnd).map((g) => g.partId));
  // Option values must not collide with arbitrary IDs from older profiles.
  const listIds = new Set(list.map((p) => p.id));
  function option(ref) {
    let key = "prompt:" + ref;
    while (listIds.has(key)) key = ":" + key;
    return key;
  }
  return (
    <>
      <p>
        {t(
          "프롬프트와 목록을 원하는 순서로 연결하세요. 원문을 수정하면 연결된 모든 조합에 반영됩니다.",
        )}
      </p>
      <TurnTrack
        ranges={ranges}
        jump={(i) => refs.current[ranges[i].part - 1]?.focus()}
      />
      {parts.map((id, i) => (
        <div className="pq-parts-row" key={partIds[i]}>
          <small>
            {id.ref ? t("프롬프트") : t("목록")}{" "}
            {byPart.get(i + 1)?.reviews.map((n) => (
              <b key={n}> · {t("{}턴 후 검토", n)}</b>
            ))}
          </small>
          <select
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-label={i + 1 + t("번째 목록")}
            value={id.ref ? option(id.ref) : id}
            onChange={(e) => {
              const ref = e.target.selectedOptions[0].dataset.ref;
              change({
                partIds: partIds.with(i, crypto.randomUUID()),
                parts: parts.with(i, ref ? { ref } : e.target.value),
              });
            }}
          >
            <optgroup label={t("목록")}>
              {list.map((p) => (
                <option key={p.id} value={p.id}>
                  {i + 1}. {p.name} · {count(p)}
                  {t("턴")}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("프롬프트")}>
              {sources.map((s) => (
                <option key={s.id} data-ref={s.id} value={option(s.id)}>
                  {i + 1}. {t("프롬프트")} · {s.title}
                </option>
              ))}
            </optgroup>
          </select>
          <button
            aria-label={i + 1 + t("번째 목록 위로")}
            disabled={!i}
            onClick={() =>
              change({
                partIds: move(partIds, i, -1),
                parts: move(parts, i, -1),
              })
            }
          >
            ↑
          </button>
          <button
            aria-label={i + 1 + t("번째 목록 아래로")}
            disabled={i === parts.length - 1}
            onClick={() =>
              change({
                partIds: move(partIds, i, 1),
                parts: move(parts, i, 1),
              })
            }
          >
            ↓
          </button>
          <button
            className="pq-danger"
            onClick={() =>
              change({
                partIds: partIds.toSpliced(i, 1),
                parts: parts.toSpliced(i, 1),
              })
            }
          >
            {t("제거")}
          </button>
          {byPart.has(i + 1) &&
            byPart.get(i + 1).end < items.length &&
            !ends.has(partIds[i]) && (
              <button
                className="pq-link pq-at-end"
                disabled={gates.length >= 100}
                onClick={() =>
                  change({
                    gates: [
                      ...gates,
                      {
                        name: t("검토 ") + (gates.length + 1),
                        partId: partIds[i],
                        partEnd: true,
                      },
                    ],
                  })
                }
              >
                ＋ {t("{}턴 후 검토", byPart.get(i + 1).end)}
              </button>
            )}
        </div>
      ))}
      <SourceButton
        label={t("＋ 프롬프트 연결")}
        disabled={parts.length >= 100}
        sources={sources}
        choose={(ref) => append({ ref })}
      >
        {t("＋ 프롬프트 연결")}
      </SourceButton>
      <select
        className="pq-attach"
        value=""
        aria-label={t("＋ 목록 연결")}
        disabled={!list.length || parts.length >= 100}
        onChange={(e) => append(list[Number(e.target.value)].id)}
      >
        <option disabled value="">
          {t("＋ 목록 연결")}
        </option>
        {list.map((p, i) => (
          <option key={p.id} value={i}>
            {p.name} · {count(p)}
            {t("턴")}
          </option>
        ))}
      </select>
    </>
  );
}

export function Transfer({ sessionId, doc, id, stage, say }) {
  const input = useRef(null);
  const dialog = useRef(null);
  const [open, setOpen] = useState(false);
  function report(message) {
    dialog.current.close();
    say(message);
  }
  function counts(selected) {
    const { lists, combos, bodies } = exportCounts(doc, selected);
    return t("목록 {} · 조합 {} · 본문 {}개 포함", lists, combos, bodies);
  }
  function download(selected, onlyStructure = false) {
    try {
      const json = onlyStructure
        ? encodeStructure(doc, selected)
        : encode(doc, selected, sessionId);
      const file = new Blob([json], { type: "application/json" });
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(file);
      anchor.download = onlyStructure
        ? "prompt-queue-structure.json"
        : selected
          ? "prompt-queue-selection.json"
          : "prompt-queue-backup.json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
    } catch (e) {
      report(e.message);
    }
  }
  return (
    <>
      <button
        className="pq-link"
        onClick={() => {
          setOpen(true);
          dialog.current.showModal();
        }}
      >
        {t("JSON 가져오기 · 내보내기")}
      </button>
      <dialog
        ref={dialog}
        aria-label={t("JSON 가져오기 · 내보내기")}
        className="pq-picker pq-transfer"
        onClose={() => setOpen(false)}
        onCancel={(e) => e.stopPropagation()}
      >
        <div className="pq-transfer-header">
          <strong>{t("JSON 가져오기 · 내보내기")}</strong>
          <button onClick={() => dialog.current.close()}>{t("닫기")}</button>
        </div>
        <section>
          <strong>{t("구조만")}</strong>
          <Notes>
            {t(
              "이름과 본문은 제외됩니다. 순서, 반복 횟수, 사용 여부, 연결과 검토 위치는 공개됩니다.",
            )}
          </Notes>
          <div className="pq-transfer-row">
            <button
              className="pq-link"
              disabled={!id}
              onClick={() => download(id, true)}
            >
              {t("구조만 공유")}
            </button>
            <button disabled={!id} onClick={() => download(undefined, true)}>
              {t("전체 구조 공유")}
            </button>
          </div>
        </section>
        <section>
          <strong>{t("본문 포함")}</strong>
          <Notes warn>
            {t(
              "선택한 목록의 연결 원문도 포함합니다. 본문 속 개인정보·경로는 자동으로 제거되지 않습니다.",
            )}
          </Notes>
          <div className="pq-transfer-row">
            <button disabled={!id} onClick={() => download(id)}>
              {t("선택 내보내기")}
            </button>
            {open && id && <small>{counts(id)}</small>}
            <button onClick={() => download()}>{t("전체 내보내기")}</button>
            {open && <small>{counts()}</small>}
          </div>
        </section>
        <div className="pq-transfer-footer">
          <button onClick={() => input.current.click()}>
            {t("JSON 가져오기")}
          </button>
          <button
            onClick={() => {
              try {
                const result = stageExamples(doc, starterLists(), sessionId);
                dialog.current.close();
                stage(result, doc);
              } catch (e) {
                report(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            {t("기본 목록 추가")}
          </button>
          <input
            hidden
            ref={input}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            aria-label={t("JSON 파일")}
            onChange={async (e) => {
              const file = e.target.files[0];
              e.target.value = "";
              if (!file) return;
              dialog.current.close();
              if (file.size > limit)
                return say(t("2 MiB 이하의 JSON 파일을 선택하세요."));
              try {
                stage(prepareImport(doc, await file.text(), sessionId), doc);
              } catch (e) {
                say(e.message);
              }
            }}
          />
        </div>
      </dialog>
    </>
  );
}

export function ImportReview({
  sessionId,
  incoming,
  accept,
  cancel,
  back = null,
}) {
  const { list, combos, library, conflicts } = incoming;
  const [selected, select] = useState(combos[0] ?? list[0]);
  const sources = new Map(library.map((x) => [x.id, x]));
  const presets = new Map(list.map((p) => [p.id, p]));
  const entries = [...combos, ...list];
  const anchors = useRef(new Map());
  return (
    <>
      <main className="pq-import-review">
        <strong>{t("가져오기 미리보기")}</strong>
        <p>
          {t("목록")} {list.length}
          {t("개 · 조합")} {combos.length}
          {t("개 · 독립 원문")} {library.length}
          {t("개")}
        </p>
        {conflicts.length > 0 && (
          <section className="pq-import-conflicts">
            <strong>{t("같은 이름은 사본으로 추가합니다.")}</strong>
            {conflicts.map(({ name, next }) => (
              <p key={next}>
                {name} → {next}
              </p>
            ))}
          </section>
        )}
        <Notes>
          {t(
            "이름을 눌러 실제 전송될 문구를 확인하세요. 추가한 뒤 저장해야 프로필에 반영됩니다.",
          )}
        </Notes>
        {list.some((p) => p.rows.some((r) => r.inputs)) && (
          <small>{t("실행 입력은 치환 전 문구로 표시됩니다.")}</small>
        )}
        <Changes
          doc={incoming}
          session={sessionId}
          openSource={(id) => anchors.current.get(id)?.focus()}
        />
        <nav className="pq-import-tabs">
          {entries.map((p) => (
            <button
              key={p.id}
              aria-pressed={selected === p}
              onClick={() => select(p)}
            >
              {p.name}
            </button>
          ))}
        </nav>
        {!!selected && (
          <ol>
            {describePlan(resolvePreset(selected, sources, presets), {
              session: sessionId,
            }).items.map(({ text }, i) => (
              <li key={i}>{text}</li>
            ))}
          </ol>
        )}
        {!!library.length && (
          <section className="pq-import-sources">
            <strong>{t("원문 전체 확인")}</strong>
            {library.map((x) => (
              <article
                key={x.id}
                tabIndex={-1}
                ref={(node) => {
                  if (node) anchors.current.set(x.id, node);
                  else anchors.current.delete(x.id);
                }}
              >
                <strong>{x.title}</strong>
                <p style={{ whiteSpace: "pre-wrap" }}>{x.text}</p>
              </article>
            ))}
          </section>
        )}
      </main>
      <footer>
        <div className="pq-actions">
          <button onClick={cancel}>{t("가져오기 취소")}</button>
          {back && <button onClick={back}>{t("편집")}</button>}
          <button className="start" onClick={() => accept(entries[0]?.id)}>
            {t("목록에 추가")}
          </button>
        </div>
      </footer>
    </>
  );
}

export function StructureForm({ doc, structure, sessionId, accept, cancel }) {
  const prefix = useId();
  const { labels, uses } = structure;
  const [ready, stage] = useState(null);
  const [values, setValues] = useState(() => labels.map(() => ""));
  const [page, setPage] = useState(0);
  const [error, fail] = useState("");
  if (ready)
    return (
      <ImportReview
        sessionId={sessionId}
        incoming={ready}
        accept={(id) => accept(id, ready)}
        cancel={cancel}
        back={() => stage(null)}
      />
    );
  const size = 6;
  const first = page * size;
  const missing = values.findIndex((v) => !v.trim());
  function preview() {
    try {
      stage(completeStructure(doc, structure, values, sessionId));
    } catch (e) {
      fail(e.message);
    }
  }
  return (
    <>
      <main className="pq-fill" key={page}>
        <strong>{t("구조 가져오기")}</strong>
        <FillProgress
          completed={values.filter((v) => v.trim()).length}
          total={labels.length}
        />
        <p>{t("모든 본문을 입력하세요.")}</p>
        {labels.slice(first, first + size).map((label, i) => {
          const index = first + i;
          return (
            <label key={index}>
              {label}
              {uses[index] && (
                <small id={prefix + index}>{uses[index].join(" / ")}</small>
              )}
              <textarea
                aria-label={label}
                aria-describedby={uses[index] ? prefix + index : undefined}
                rows={2}
                value={values[index]}
                onChange={(e) => {
                  setValues(values.with(index, e.target.value));
                  fail("");
                }}
              />
            </label>
          );
        })}
        {labels.length > size && (
          <div>
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              {t("이전")}
            </button>
            {page + 1} / {Math.ceil(labels.length / size)}
            <button
              disabled={first + size >= labels.length}
              onClick={() => setPage(page + 1)}
            >
              {t("다음")}
            </button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </main>
      <footer>
        <div className="pq-actions">
          <button onClick={cancel}>{t("가져오기 취소")}</button>
          {missing !== -1 && Math.floor(missing / size) !== page && (
            <button onClick={() => setPage(Math.floor(missing / size))}>
              {t("빈칸으로 이동")}
            </button>
          )}
          <button className="start" disabled={missing !== -1} onClick={preview}>
            {t("미리보기")}
          </button>
        </div>
      </footer>
    </>
  );
}
