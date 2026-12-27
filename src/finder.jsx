import { t } from "./i18n.js";
import { useState, useRef, useEffect, useId, useMemo } from "react";
import { normalize, groupMatches } from "./catalog.js";

function useQuery() {
  const [value, setValue] = useState(""),
    [query, setQuery] = useState("");
  const composing = useRef(false);
  const props = {
    value,
    onChange: (e) => {
      setValue(e.target.value);
      if (!composing.current && !e.nativeEvent.isComposing)
        setQuery(e.target.value);
    },
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: (e) => {
      composing.current = false;
      setValue(e.target.value);
      setQuery(e.target.value);
    },
  };
  return { props, query, composing };
}

export function Finder({ entries, preset, select, prefs, link }) {
  const { props, query } = useQuery();
  const [limit, setLimit] = useState(32);
  const {
    pinned,
    recent,
    rest: results,
    ids: matches,
  } = groupMatches(entries, query, prefs);
  function button(id) {
    const { preset: p, count } = entries.get(id);
    const row = (
      <button key={id} aria-pressed={p === preset} onClick={() => select(id)}>
        <span>{p.name || t("이름 없음")}</span> <small>{count}</small>
      </button>
    );
    return link && !p.parts ? (
      <div className="pq-material" key={id}>
        {row}
        <button
          className="pq-link"
          aria-label={t("＋ 목록 연결") + " · " + p.name}
          onClick={() => link(id)}
        >
          ＋
        </button>
      </div>
    ) : (
      row
    );
  }
  return (
    <>
      <input
        type="search"
        placeholder={t("목록 검색")}
        aria-label={t("목록 이름 또는 원문 제목 검색")}
        {...props}
      />
      <nav className="pq-results" aria-label={t("목록 검색 결과")} key={query}>
        {!!pinned.length && (
          <section>
            <strong>{t("고정")} </strong>
            {pinned.map(button)}
          </section>
        )}
        {!!recent.length && (
          <section>
            <strong>{t("최근 실행")} </strong>
            {recent.map(button)}
          </section>
        )}
        {[false, true].map((combo) => {
          const ids = results
            .slice(0, limit)
            .filter((id) => !!entries.get(id).preset.parts === combo);
          return ids.length ? (
            <section key={String(combo)}>
              <strong>{combo ? t("조합") : t("목록")}</strong>
              {ids.map(button)}
            </section>
          ) : null;
        })}
        {results.length > limit && (
          <button onClick={() => setLimit((n) => n + 32)}>
            {t("더 보기 ·")} {results.length - limit}
            {t("개 남음")}
          </button>
        )}
        {!matches.length && <p>{t("검색 결과가 없습니다.")}</p>}
      </nav>
    </>
  );
}

export function SourceButton({
  label,
  children,
  disabled = false,
  sources,
  choose,
  exclude = undefined,
  empty = undefined,
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  return (
    <>
      <button
        disabled={disabled}
        ref={trigger}
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      {open && (
        <Picker
          {...{ sources, choose, exclude, empty }}
          close={() => {
            setOpen(false);
            trigger.current?.focus();
          }}
        />
      )}
    </>
  );
}

function Picker({ sources, exclude, empty, choose, close: dismiss }) {
  const dialog = useRef(null);
  const id = useId();
  const { query, props, composing } = useQuery();
  const [cursor, setCursor] = useState(0);
  const key = normalize(query);
  const matches = useMemo(
    () =>
      sources.filter(
        (x) => x.id !== exclude && (!key || normalize(x.title).includes(key)),
      ),
    [sources, exclude, key],
  );
  const offset = Math.floor(cursor / 20) * 20;
  const page = matches.slice(offset, offset + 20);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    el.querySelector("input").focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current
      .querySelector("[aria-selected=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor, query]);
  function close() {
    dialog.current.close();
    dismiss();
  }
  function pick(value) {
    close();
    choose(value);
  }
  function keys(e) {
    if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229)
      return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (matches[cursor]) pick(matches[cursor].id);
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((i) =>
        Math.max(
          0,
          Math.min(matches.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)),
        ),
      );
    }
  }
  return (
    <dialog
      ref={dialog}
      className="pq-picker"
      aria-label={t("원문 선택")}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!composing.current) close();
      }}
    >
      <div className="pq-picker-head">
        <strong>
          {t("원문 선택 ·")} {matches.length}
          {t("개")}
        </strong>
        <button onClick={close}>{t("선택 취소")}</button>
      </div>
      <input
        role="combobox"
        placeholder={t("원문 제목 검색")}
        aria-label={t("원문 제목 검색")}
        aria-controls={id}
        aria-expanded="true"
        aria-activedescendant={matches.length ? id + "-" + cursor : undefined}
        {...props}
        onChange={(e) => {
          props.onChange(e);
          setCursor(0);
        }}
        onCompositionEnd={(e) => {
          props.onCompositionEnd(e);
          setCursor(0);
        }}
        onKeyDown={keys}
      />
      {empty && <button onClick={() => pick("")}>{empty}</button>}
      <div role="listbox" id={id} aria-label={t("원문 검색 결과")}>
        {page.map((x, i) => (
          <button
            role="option"
            key={x.id}
            id={id + "-" + (offset + i)}
            aria-selected={cursor === offset + i}
            tabIndex={-1}
            onClick={() => pick(x.id)}
          >
            <strong>{x.title}</strong>{" "}
            <small>
              {x.text.slice(0, 68).toWellFormed()}
              {x.text.length > 68 ? "…" : ""}
            </small>
          </button>
        ))}
      </div>
      {!matches.length && <p>{t("검색 결과가 없습니다.")}</p>}
      {matches.length > 20 && (
        <div className="pq-picker-pager">
          <button disabled={!offset} onClick={() => setCursor(offset - 20)}>
            {t("이전")}
          </button>
          {offset + 1}–{offset + page.length}
          <button
            disabled={offset + 20 >= matches.length}
            onClick={() => setCursor(offset + 20)}
          >
            {t("다음")}
          </button>
        </div>
      )}
    </dialog>
  );
}
