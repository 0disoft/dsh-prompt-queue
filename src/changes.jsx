import { useMemo, useRef, useState } from "react";
import { createCatalog } from "./catalog.js";
import { changeImpact } from "./impact.js";
import { t } from "./i18n.js";

export function Changes({ base = null, doc, session, openSource }) {
  const { rows, library } = useMemo(() => {
    const catalog = createCatalog();
    const before = catalog(base ?? { list: [], combos: [], library: [] });
    const after = catalog(doc);
    return {
      rows: changeImpact(before, after, session),
      library: after.library,
    };
  }, [base, doc, session]);
  const combos = rows.filter((r) => r.combo).length;
  return (
    <section className="pq-changes">
      <strong>
        {t("변경 비교")} · {t("목록")} {rows.length - combos} · {t("조합")}{" "}
        {combos}
      </strong>
      <small>{t("조건부 반복은 최대 턴 수로 비교합니다.")}</small>
      {rows.map((row) => {
        const [a, b] = row.reviews.map((x) => x.join(", ") || "—");
        return (
          <div key={row.id}>
            <strong>
              {row.combo ? t("조합") : t("목록")} · {row.name || t("이름 없음")}
            </strong>
            <span>
              {row.changed === null ? (
                t("확인 불가")
              ) : (
                <>
                  {" "}
                  {row.before !== row.after && (
                    <>
                      {row.before} → {row.after} ·{" "}
                    </>
                  )}
                  {t("변경 {}턴", row.changed)}
                </>
              )}
            </span>
            {a !== b && (
              <span>
                {t("검토 지점")} {a} → {b}
              </span>
            )}
            {row.refs.map((id) => (
              <button
                className="pq-link"
                key={id}
                onClick={() => openSource(id)}
              >
                {library.get(id)?.title || t("이름 없음")}
              </button>
            ))}
          </div>
        );
      })}
    </section>
  );
}

export function ReviewChanges({ base, doc, session, openSource }) {
  const dialog = useRef(null);
  const [visible, show] = useState(false);
  return (
    <>
      <button
        onClick={() => {
          show(true);
          dialog.current.showModal();
        }}
      >
        {t("변경 비교")}
      </button>
      <dialog
        className="pq-picker"
        ref={dialog}
        onCancel={(e) => e.stopPropagation()}
        onClose={() => show(false)}
        aria-label={t("변경 비교")}
      >
        <button onClick={() => dialog.current.close()}>{t("닫기")}</button>
        {visible && (
          <Changes
            {...{ base, doc, session }}
            openSource={(id) => {
              dialog.current.close();
              openSource(id);
            }}
          />
        )}
      </dialog>
    </>
  );
}
