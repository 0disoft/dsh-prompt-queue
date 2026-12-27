import { reviewAfter } from "./progress.js";
import { admission } from "./execution.js";
import { useMemo, memo, useRef, useEffect, useId, useState } from "react";
import { t } from "./i18n.js";
import { groupMatches } from "./catalog.js";

const icons = {
  undo: "M9 4 3 10l6 6M3 10h12a6 6 0 0 1 0 12h-3",
  redo: "m15 4 6 6-6 6M21 10H9a6 6 0 0 0 0 12h3",
  search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  back: "M10 5l-7 7 7 7M3 12h18",
  play: "M6 4l13 8-13 8z",
  eye: "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  pin: "M14 3l7 7-3 1-4 4v4l-9-9h4l4-4zM9 15l-6 6",
};
export function Icon({ name }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.75"
      fill={name === "play" ? "currentColor" : "none"}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}

function QuickOptionRow({ entry, selected, uid, pick, input, unit }) {
  const { preset, count } = entry;
  const key = preset.id;
  return (
    <button
      id={uid + key}
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      onClick={() => {
        pick(key);
        input.current.focus();
      }}
    >
      <span>{preset.name}</span>
      <small>
        {count}
        {unit}
      </small>
    </button>
  );
}
const QuickOption = memo(QuickOptionRow);

export function TurnTrack({ ranges, jump }) {
  if (!ranges.length) return null;
  return (
    <nav className="pq-track" aria-label={t("단계")}>
      {ranges.map(({ start, end }, i) => (
        <button
          key={start}
          style={{ flexGrow: end - start + 1 }}
          onClick={() => jump(i, start)}
        >
          {start === end ? start : start + "–" + end}
          {t("턴")}
        </button>
      ))}
    </nav>
  );
}

export function turnRanges(items, span = Infinity) {
  const ranges = [];
  for (const [index, item] of items.entries()) {
    let range = ranges.at(-1);
    if (
      !range ||
      range.part !== item.origin.part ||
      index + 1 - range.start >= span
    ) {
      range = {
        part: item.origin.part,
        start: index + 1,
        end: index + 1,
        reviews: [],
      };
      ranges.push(range);
    }
    range.end = index + 1;
    if (reviewAfter(items, index)) range.reviews.push(index + 1);
  }
  return ranges;
}

function Sequence({ items, combo }) {
  const rows = [];
  for (const [index, item] of items.entries()) {
    const last = rows.at(-1);
    if (
      last &&
      last.item.origin.part === item.origin.part &&
      last.item.origin.row === item.origin.row &&
      !last.item.review &&
      last.item.text === item.text
    ) {
      last.end = index + 1;
      last.item = item;
    } else rows.push({ start: index + 1, end: index + 1, item });
  }
  return (
    <ol className="pq-order" tabIndex={0} aria-label={t("단계")}>
      {rows.map(({ start, end, item }, i) => {
        const part =
          combo && rows[i - 1]?.item.origin.part !== item.origin.part;
        const title = item.task?.title;
        const body = item.text.trim();
        const review = reviewAfter(items, end - 1);
        return (
          <li key={start} data-review={review}>
            {part && (
              <div className="pq-part">{item.task?.list || t("이름 없음")}</div>
            )}
            <span
              className={start === end ? "pq-ordinal" : "pq-ordinal pq-range"}
            >
              {start === end
                ? String(start).padStart(2, "0")
                : start + "–" + end}
            </span>
            <div>
              {title &&
                title !== body &&
                !(part && title === item.task?.list) &&
                title !== item.task?.list + " · " + item.origin.row && (
                  <span className="pq-order-title">{title}</span>
                )}
              <span className="pq-order-body">
                {body.slice(0, 160).toWellFormed()}
                {body.length > 160 ? "…" : ""}
              </span>
              {item.group && <strong>{t("조건부 종료")}</strong>}
              {review && (
                <strong>
                  {t("{}턴 후 검토", end)} · {item.reviewName}
                </strong>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Quick({
  entries,
  prefs,
  id,
  activate,
  active,
  advanced,
  waiting,
  planFor,
}) {
  const [query, setQuery] = useState("");
  const [picked, pick] = useState(id);
  const [limit, more] = useState(32);
  const input = useRef(null),
    box = useRef(null),
    uid = useId();
  const { pinned, recent, rest, ids } = useMemo(
    () => groupMatches(entries, query, prefs),
    [entries, query, prefs],
  );
  // The catalog stores lists before combinations. Keep its order so arrow
  // navigation and pagination follow the visible groups, including search.
  const split = useMemo(
    () => rest.findIndex((key) => entries.get(key).preset.parts),
    [rest, entries],
  );
  /** @type {[string,string[]][]} */
  const groups = [
    [t("고정"), pinned],
    [t("최근 실행"), recent],
    [t("내 목록"), split < 0 ? rest : rest.slice(0, split)],
    [t("조합"), split < 0 ? [] : rest.slice(split)],
  ];
  const index = ids.length ? Math.max(0, ids.indexOf(picked)) : -1;
  const selected = ids[index];
  const visibleLimit = Math.max(limit, index + 1);
  const entry = entries.get(selected);
  let plan, problem;
  try {
    if (entry) plan = planFor(entry);
  } catch (error) {
    problem = error.message;
  }
  const info = admission(plan, advanced, waiting);
  const disabled = active || !plan || info.blocked;
  useEffect(() => {
    if (!active) input.current?.focus();
  }, [active]);
  useEffect(() => {
    const list = box.current;
    if (!list) return;
    const reveal = () =>
      list
        .querySelector("[aria-selected=true]")
        ?.scrollIntoView({ block: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [selected, limit]);
  function onKeyDown(event) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (!entry) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (!disabled && !event.repeat) activate(selected, "run");
      return;
    }
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next =
      (index + (event.key === "ArrowDown" ? 1 : -1) + ids.length) % ids.length;
    if (next >= limit) more(next + 1);
    pick(ids[next]);
  }
  return (
    <>
      <main className="pq-quick">
        <div className="pq-browse">
          <label className="pq-search">
            <Icon name="search" />
            <input
              type="search"
              ref={input}
              role="combobox"
              aria-expanded="true"
              aria-controls={uid}
              aria-activedescendant={entry ? uid + selected : undefined}
              aria-label={t("목록 이름 또는 원문 제목 검색")}
              placeholder={t("목록 이름 또는 원문 제목 검색")}
              value={query}
              onKeyDown={onKeyDown}
              onChange={(e) => {
                setQuery(e.target.value);
                pick(null);
                more(32);
              }}
            />
          </label>
          <nav
            ref={box}
            id={uid}
            role="listbox"
            aria-label={t("내 목록")}
            className="pq-results"
          >
            {groups.map(([label, group]) => {
              if (!group.length) return null;
              const visible = group.slice(
                0,
                Math.max(0, visibleLimit - ids.indexOf(group[0])),
              );
              return visible.length ? (
                <section role="group" aria-label={label} key={label}>
                  <strong>{label}</strong>
                  {visible.map((key) => (
                    <QuickOption
                      key={key}
                      entry={entries.get(key)}
                      selected={key === selected}
                      uid={uid}
                      pick={pick}
                      input={input}
                      unit={t("턴")}
                    />
                  ))}
                </section>
              ) : null;
            })}
            {!entry && <p>{t("검색 결과가 없습니다.")}</p>}
            {ids.length > visibleLimit && (
              <button onClick={() => more(visibleLimit + 32)}>
                {t("더 보기 ·")} {ids.length - visibleLimit}
                {t("개 남음")}
              </button>
            )}
          </nav>
        </div>
        {entry && (
          <aside className="pq-summary" key={selected}>
            <div className="pq-overview" aria-live="polite">
              <strong>{entry.preset.name || t("이름 없음")}</strong>
              <small>
                {entry.preset.parts ? t("조합") : t("목록")} ·{" "}
                {t("최대 {}턴", entry.count)} ·{" "}
                {entry.hasReview ? t("검토 있음") : t("검토 없음")}
              </small>
            </div>
            {plan && (
              <Sequence items={plan.items} combo={!!entry.preset.parts} />
            )}
            {(problem || info.detail) && (
              <small
                className="pq-admission"
                role={problem || info.blocked ? "alert" : "status"}
              >
                {problem || info.detail}
              </small>
            )}
          </aside>
        )}
      </main>
      <footer className="pq-actions">
        <button
          className="pq-link"
          onClick={() => activate(selected ?? id, "lists")}
        >
          {t("목록 관리")}
        </button>
        <small className="pq-keys">
          <kbd>↑ ↓</kbd> {t("이동")}　<kbd>Enter</kbd>{" "}
          {entry?.needsInputs ? t("실행 입력") : t("실행")}
        </small>
        <button disabled={!entry} onClick={() => activate(selected, "preview")}>
          {t("미리보기")}
        </button>
        <button
          className="start"
          disabled={disabled}
          onClick={() => activate(selected, "run")}
        >
          {entry ? info.label : t("실행")}
        </button>
      </footer>
    </>
  );
}

export function StepList({ preset, library, choose, selected = null }) {
  const active = useRef(null);
  const [focused, setFocused] = useState(null);
  const expanded = focused ?? selected;
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [expanded]);
  return (
    <nav className="pq-steps" aria-label={t("단계")}>
      {preset.rows.map((row, i) => {
        const source = library.get(row.ref);
        const body = (source?.text ?? row.text ?? "").trim();
        const open = expanded === row.rowId;
        const title =
          source?.title ||
          (body
            ? open
              ? i + 1 + t("행")
              : body.slice(0, 80).toWellFormed()
            : t("빈 프롬프트"));
        return (
          <button
            key={row.rowId}
            ref={open ? active : null}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible"))
                setFocused(row.rowId);
            }}
            onBlur={() => setFocused(null)}
            data-expanded={open}
            data-repeat={row.enabled !== false && row.repeat > 1}
            data-off={row.enabled === false}
            className="pq-step"
            aria-pressed={selected === row.rowId}
            onClick={() => choose(row.rowId)}
          >
            <span className="pq-index">{i + 1}</span>
            <span className="pq-caption">
              {title}
              {selected === null &&
                !open &&
                source?.title &&
                body &&
                body !== source.title.trim() && (
                  <span className="pq-excerpt">
                    {body.slice(0, 100).toWellFormed()}
                    {body.length > 100 ? "…" : ""}
                  </span>
                )}
              {open && body && body !== title.trim() && (
                <em>
                  {body.length > 64 ? (
                    <>
                      {body.slice(0, 48).toWellFormed()}
                      <bdi>…{body.slice(-28).toWellFormed()}</bdi>
                    </>
                  ) : (
                    body
                  )}
                </em>
              )}
            </span>
            <small>
              {row.enabled === false ? t("사용 안 함") : "× " + row.repeat}
            </small>
          </button>
        );
      })}
    </nav>
  );
}
