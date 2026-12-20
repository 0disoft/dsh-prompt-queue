import { currentLanguage, t } from "./i18n.js";
import { MAX_TURNS } from "./wire.js";
import { Finder, SourceButton } from "./finder.jsx";
import { createCatalog } from "./catalog.js";
import { Gates } from "./gates.jsx";
import { summary } from "./progress.js";
import { Conflicts } from "./conflicts.jsx";
import { compare } from "./merge.js";
import { Parts, Transfer, ImportReview } from "./workflows.jsx";
import { useState, useRef, useMemo } from "react";
import { move, removeSource, resolvePreset, validate } from "./library.js";
import { compilePlan } from "./presets.js";

const blank = () => ({ rowId: crypto.randomUUID(), text: "", repeat: 1 });
const replace = (rows, i, row) => rows.map((old, j) => (j === i ? row : old));
function SourceEditor({ doc, source, update, back }) {
  const [replacement, setReplacement] = useState("");
  const direct = doc.list.filter((p) =>
    p.rows.some((r) => r.ref === source.id),
  );
  const used = [
    ...direct,
    ...doc.combos.filter((p) =>
      p.parts.some((id) => direct.some((d) => d.id === id)),
    ),
  ];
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
        t("원문을 삭제하고 연결된 행을 ") +
          (replacement ? t("다른 원문으로 교체") : t("독립 사본으로 분리")) +
          t("할까요?"),
      )
    )
      return;
    update(removeSource(doc, source.id, replacement));
    back();
  }
  return (
    <>
      <div>
        <strong>{t("공유 원문 편집")}</strong>
        <button onClick={back}>{t("목록으로")}</button>
      </div>
      <p>
        {t("사용 목록 ·")} {used.map((p) => p.name).join(" / ") || t("없음")}
      </p>
      <input
        aria-label={t("원문 이름")}
        value={source.title}
        onChange={(e) => change({ title: e.target.value })}
      />
      <textarea
        aria-label={t("공유 원문")}
        rows={9}
        value={source.text}
        onChange={(e) => change({ text: e.target.value })}
      />
      <div>
        {!!used.length && (
          <SourceButton
            label={t("삭제 시 처리")}
            sources={doc.library}
            exclude={source.id}
            empty={t("독립 사본으로 유지")}
            choose={setReplacement}
          >
            {doc.library.find((x) => x.id === replacement)?.title ??
              t("독립 사본으로 유지")}
          </SourceButton>
        )}
        <button
          disabled={!!used.length && !replacement && !source.text.trim()}
          onClick={remove}
        >
          {t("원문 삭제")}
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
      repeat: row.repeat,
      enabled: row.enabled ?? true,
    };
    setRows(
      replace(
        rows,
        i,
        ref ? { ...props, ref } : { ...props, text: source.text },
      ),
    );
  }
  return (
    <section>
      <div>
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
        {row.repeat >= 3 && row.repeat <= 5 && (
          <label
            title={t(
              "최종 응답에서 연속 두 번 미발견이면 이 행의 남은 반복을 건너뜁니다.",
            )}
          >
            <input
              type="checkbox"
              checked={!!row.earlyStop}
              onChange={(e) => patch({ earlyStop: e.target.checked })}
            />{" "}
            {t("연속 2회 미발견 시 종료")}
          </label>
        )}
        <div>
          {[-1, 1].map((delta) => (
            <button
              key={delta}
              aria-label={
                i + 1 + t("번 ") + (delta < 0 ? t("위로") : t("아래로"))
              }
              disabled={!rows[i + delta]}
              onClick={() => setRows(move(rows, i, delta))}
            >
              {delta < 0 ? "↑" : "↓"}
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
            disabled={rows.length === 1}
            onClick={() => setRows(rows.toSpliced(i, 1))}
          >
            {t("삭제")}
          </button>
        </div>
      </div>
      <div>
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
      <textarea
        aria-label={i + 1 + t("번 프롬프트")}
        readOnly={!!source}
        value={source?.text ?? row.text}
        rows={(source?.text ?? row.text).length > 100 ? 4 : 2}
        onChange={(e) => patch({ text: e.target.value })}
      />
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
  active,
  dirty,
  busy,
}) {
  const [doc, setDoc] = useState(initialDoc);
  const [base, setBase] = useState(initialDoc);
  const [diff, setDiff] = useState(null);
  const [id, setId] = useState(doc.list[0].id);
  const [sourceId, editSource] = useState(null);
  const [reviews, setReviews] = useState();
  function toggleReview(i) {
    const indices = items.flatMap((item, j) => (item.review ? [j] : []));
    setReviews(
      indices.includes(i) ? indices.filter((j) => j !== i) : [...indices, i],
    );
  }
  const [preview, show] = useState(null);
  const [message, say] = useState("");

  const [incoming, setIncoming] = useState(null);
  const latest = useRef(doc);
  latest.current = doc;
  const catalog = useMemo(createCatalog, []);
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
  const group = preset.parts ? "combos" : "list";

  const users = doc.combos.filter((x) => x.parts.includes(id));
  if (diff)
    return (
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
    );
  if (incoming)
    return (
      <ImportReview
        sessionId={sessionId}
        incoming={incoming}
        cancel={() => setIncoming(null)}
        accept={(next) => {
          update(incoming.merged);
          select(next);
          setIncoming(null);
          say(t("목록을 추가했습니다. 저장하면 프로필에 반영됩니다."));
        }}
      />
    );

  function update(next) {
    dirty.current = true;
    setDoc(next);
    say("");
    show(null);
    setReviews(undefined);
  }
  function select(id) {
    setId(id);
    show(null);
    setReviews(undefined);
    editSource(null);
    say("");
  }
  function change(patch) {
    update({
      ...doc,
      [group]: doc[group].map((p) => (p === preset ? { ...p, ...patch } : p)),
    });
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
          partIds: copy ? preset.partIds : [crypto.randomUUID()],
          parts: copy
            ? preset.parts
            : [preset.rows ? preset.id : doc.list[0].id],
        }
      : { rows: copy ? preset.rows : [blank()] };
    update({
      ...doc,
      [field]: [
        ...doc[field],
        { id, name, gates: copy ? preset.gates : undefined, ...content },
      ],
    });
    select(id);
  }
  function promote(i) {
    const ref = crypto.randomUUID();
    const { text, ...rest } = preset.rows[i];
    const rows = replace(preset.rows, i, { ...rest, ref });
    update({
      ...doc,
      library: [
        ...doc.library,
        { id: ref, title: preset.name + " · " + (i + 1), text },
      ],
      list: doc.list.map((p) => (p === preset ? { ...p, rows } : p)),
    });
    editSource(ref);
  }
  async function persist(next = doc, original = base) {
    try {
      validate(next);
      const saved = await save(next);
      setDoc(saved);
      setBase(saved);
      if (diff) {
        select(
          [...saved.list, ...saved.combos].some((x) => x.id === id)
            ? id
            : saved.list[0].id,
        );
        setDiff(null);
      }
      dirty.current = false;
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
  try {
    plan = compilePlan(
      preview
        ? { name: preset.name, items: preview }
        : resolvePreset(preset, library, listMap),
      { session: sessionId, reviews },
    );
    items = plan.items;
  } catch (e) {
    error = e.message;
  }
  const count = (p) => entries.get(p.id)?.count ?? "—";
  return (
    <>
      <main
        key={sourceId ?? (preview ? "preview" : id)}
        inert={busy ? "" : undefined}
      >
        {sourceId ? (
          <SourceEditor
            key={sourceId}
            doc={doc}
            source={library.get(sourceId)}
            update={update}
            back={() => editSource(null)}
          />
        ) : preview ? (
          <>
            <strong>
              {t("이번 실행만 편집 ·")} {preview.length}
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
              {t(
                "저장된 원문은 유지됩니다. 편집 화면으로 돌아가면 임시 변경이 사라집니다.",
              )}
            </p>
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
                  rows={3}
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
                {i < preview.length - 1 && (
                  <label>
                    <input
                      type="checkbox"
                      checked={!!(items[i] ?? preview[i]).review}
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
          <>
            <Finder
              entries={entries}
              preset={preset}
              select={select}
              prefs={prefs}
              pin={preference}
              disabled={!writable || pinning}
            />
            <nav>
              <button onClick={() => add(false)}>{t("＋ 새 목록")}</button>
              <button onClick={() => add(false, true)}>
                {t("＋ 새 조합")}
              </button>
            </nav>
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
            <div>
              <SourceButton
                label={t("원문 라이브러리")}
                sources={doc.library}
                choose={editSource}
              >
                {t("원문 라이브러리 ·")} {library.size}
              </SourceButton>
              <button onClick={() => add(true)}>{t("목록 복제")}</button>
              <button
                disabled={
                  !!users.length || (!preset.parts && doc.list.length === 1)
                }
                onClick={() => {
                  if (
                    !confirm(t("이 목록을 삭제할까요? 공유 원문은 남습니다."))
                  )
                    return;
                  const next = doc[group].filter((p) => p !== preset);
                  update({ ...doc, [group]: next });
                  select(next[0]?.id ?? doc.list[0].id);
                }}
              >
                {t("목록 삭제")}
              </button>
            </div>
            <input
              aria-label={t("목록 이름")}
              placeholder={t("목록 이름")}
              value={preset.name}
              onChange={(e) => change({ name: e.target.value })}
            />
            <Gates
              preset={preset}
              library={library}
              list={listMap}
              change={change}
            />
            {preset.parts ? (
              <Parts
                partIds={preset.partIds}
                parts={preset.parts}
                list={doc.list}
                count={count}
                change={change}
              />
            ) : (
              <>
                {users.length > 0 && (
                  <p>
                    {t("사용 중인 조합 ·")}{" "}
                    {users.map((x) => x.name).join(", ")}{" "}
                    {t("· 연결을 해제하면 삭제할 수 있습니다.")}
                  </p>
                )}
                <small>
                  {t(
                    "변수 사용 시 {{step}}은 원래 목록의 행 번호, {{repeat_index}}는 행 안의 반복 번호입니다. 둘 다 1부터 시작합니다.",
                  )}
                </small>
                {preset.rows.map((row, i) => (
                  <Row
                    sources={doc.library}
                    key={row.rowId}
                    row={row}
                    i={i}
                    rows={preset.rows}
                    setRows={(rows) => change({ rows })}
                    library={library}
                    editSource={editSource}
                    promote={() => promote(i)}
                  />
                ))}
                <button
                  disabled={preset.rows.length >= 100}
                  onClick={() => change({ rows: [...preset.rows, blank()] })}
                >
                  {t("＋ 프롬프트")}
                </button>
              </>
            )}
          </>
        )}
      </main>
      <footer>
        {!sourceId && !preview && items.length > 1 && (
          <label>
            <input
              type="checkbox"
              checked={items[0].review}
              onChange={() => toggleReview(0)}
            />{" "}
            {t("이번 실행만 첫 턴 후 검토")}
          </label>
        )}
        {!sourceId && (
          <div className="pq-target">
            {t("대상 세션 ·")} {sessionId}
          </div>
        )}
        {!sourceId && items.length > 0 && (
          <small
            style={{
              whiteSpace: "nowrap",
              overflowX: "auto",
              maxWidth: "100%",
            }}
          >
            {summary(items)}
          </small>
        )}
        <small role="status">
          {error ||
            message ||
            (!writable
              ? t("저장소를 열 수 없어 기본 목록만 불러왔습니다.")
              : dirty.current
                ? t(
                    "저장하지 않은 변경이 있습니다. 저장하면 모든 목록에 반영됩니다.",
                  )
                : t(
                    "현재 세션에서 순서대로 실행합니다. 새로고침 후에는 PQ에서 복구하세요.",
                  ))}
        </small>
        <div>
          {!preview && (
            <button disabled={!writable || busy} onClick={() => persist()}>
              {t("저장")}
            </button>
          )}
          {!sourceId && (
            <>
              <button
                disabled={busy || (!preview && !!error)}
                onClick={() => {
                  say("");
                  if (preview) setReviews(undefined);
                  show(preview ? null : plan.items);
                }}
              >
                {preview ? t("편집") : t("미리보기")}
              </button>
              <button
                className="start"
                disabled={busy || active || !!error}
                onClick={() => {
                  start(
                    plan,
                    saved(id) && writable
                      ? () => preference("recent", id)
                      : undefined,
                  );
                  setReviews(undefined);
                  if (preview) show(null);
                }}
              >
                {items.length}
                {t("턴 실행")}
              </button>
            </>
          )}
        </div>
      </footer>
    </>
  );
}
