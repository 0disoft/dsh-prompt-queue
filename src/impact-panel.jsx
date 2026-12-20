import { useMemo, useState } from "react";
import { t } from "./i18n.js";
import { compareTurns } from "./impact.js";

function Positions({ entry, library, list, source, saved, session }) {
  const { preset, active } = entry;
  if (!active) return <small>{t("사용 안 함")}</small>;
  let result;
  try {
    result = compareTurns(preset, library, list, source, saved, session);
  } catch (error) {
    return (
      <small role="alert">
        {t("오류")} · {error.message}
      </small>
    );
  }
  const { positions, count, conditional } = result;
  return (
    <>
      <strong>
        {conditional ? t("최대 {}턴", count) : t("변경 {}턴", count)}
      </strong>
      {positions.map(({ part, row, start, end, reviews }) => (
        <small key={start}>
          {preset.parts && t("구간 {} · ", part)}
          {t("{}행 · {}턴", row, start === end ? start : start + "–" + end)}
          {reviews.map(({ turn, name }) => (
            <b key={turn}>
              {" "}
              · {t("{}턴 후 검토", turn)} · {name}
            </b>
          ))}
        </small>
      ))}
    </>
  );
}

const pageSize = 6;
export function Impact({ usage, library, list, source, saved, session }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const { entries, direct, combined } = usage;
  const last = Math.ceil(entries.length / pageSize) - 1;
  const current = Math.min(page, last);
  const details = useMemo(
    () =>
      open &&
      entries
        .slice(current * pageSize, (current + 1) * pageSize)
        .map((entry) => (
          <article key={entry.preset.id}>
            <span>{entry.preset.name || t("이름 없음")}</span>
            <Positions {...{ entry, library, list, source, saved, session }} />
          </article>
        )),
    [open, entries, current, library, list, source, saved, session],
  );
  if (!entries.length)
    return (
      <small>
        {t("사용 목록 ·")} {t("없음")}
      </small>
    );
  return (
    <details
      className="pq-impact"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {t("본문 영향 · 활성 연결")} · {t("목록")} {direct} · {t("조합")}{" "}
        {combined}
        {saved?.text === source.text && <> · {t("본문 변경 없음")}</>}
      </summary>
      <small>
        {t(
          "현재 순서에서 활성 행만 비교합니다. 조건부 종료 시 실제 턴은 줄어들 수 있습니다.",
        )}
      </small>
      {details}
      {last > 0 && (
        <div>
          <button disabled={!current} onClick={() => setPage(current - 1)}>
            {t("이전")}
          </button>
          {current + 1} / {last + 1}
          <button
            disabled={current === last}
            onClick={() => setPage(current + 1)}
          >
            {t("다음")}
          </button>
        </div>
      )}
    </details>
  );
}
