import { useRef, useState } from "react";
import { t } from "./i18n.js";
import { exampleRemoval, listRemoval } from "./removal.js";

export function DeleteButton({ doc, preset = null, update }) {
  const ref = useRef(null);
  const [plan, setPlan] = useState(null);
  const label = !preset
    ? t("기본 예제 전체 삭제")
    : preset.parts
      ? t("조합 삭제")
      : t("목록 삭제");
  function show() {
    const result = !preset
      ? exampleRemoval(doc)
      : preset.parts
        ? { next: { ...doc, combos: doc.combos.filter((p) => p !== preset) } }
        : listRemoval(doc, preset.id);
    setPlan(result);
    ref.current.showModal();
  }
  function apply(next) {
    ref.current.close();
    update(next, { rowId: null, sourceId: null });
  }
  const removed = plan?.removed;
  const linked = plan?.affected?.length > 0;
  const empty =
    removed &&
    !removed.library.length &&
    !removed.list.length &&
    !removed.combos.length;
  return (
    <>
      <button className="pq-danger" onClick={show}>
        {label}
      </button>
      <dialog
        ref={ref}
        className="pq-picker pq-removal"
        aria-label={label}
        onClose={() => setPlan(null)}
        onCancel={(e) => e.stopPropagation()}
      >
        {plan && (
          <>
            <strong>
              {label}
              {preset && " · " + preset.name}
            </strong>
            {removed ? (
              <>
                <p>
                  {t(
                    "직접 만든 항목과 수정한 예제, 이들이 사용하는 항목은 유지됩니다.",
                  )}
                </p>
                {empty ? (
                  <p>{t("삭제할 기본 예제가 없습니다.")}</p>
                ) : (
                  <dl>
                    {[
                      [t("프롬프트"), removed.library],
                      [t("목록"), removed.list],
                      [t("조합"), removed.combos],
                    ].map(
                      ([title, items]) =>
                        items.length > 0 && (
                          <div key={title}>
                            <dt>
                              {title} · {items.length}
                            </dt>
                            <dd>
                              {items
                                .map((item) => item.name ?? item.title)
                                .join(", ")}
                            </dd>
                          </div>
                        ),
                    )}
                  </dl>
                )}
              </>
            ) : preset.parts ? (
              <p>
                {t("이 조합을 삭제할까요? 연결된 프롬프트와 목록은 남습니다.")}
              </p>
            ) : (
              <>
                <p>{t("이 목록을 삭제할까요? 공유 원문은 남습니다.")}</p>
                {linked && (
                  <>
                    <strong>{t("연결 해제 시 변경 사항")}</strong>
                    <ul>
                      {plan.affected.map(
                        ({ combo, removed, remaining, reviews }) => (
                          <li key={combo.id} data-deleted={!remaining}>
                            <b>{combo.name}</b> ·{" "}
                            {remaining
                              ? t(
                                  "연결 {}개 제거 · 검토 지점 {}개 제거",
                                  removed,
                                  reviews,
                                )
                              : t("남는 항목이 없어 조합도 삭제됩니다.")}
                          </li>
                        ),
                      )}
                    </ul>
                  </>
                )}
              </>
            )}
            <div className="pq-actions">
              <button onClick={() => ref.current.close()}>{t("취소")}</button>
              {!empty &&
                (linked ? (
                  <>
                    {plan.affected.some((x) => x.remaining > 0) && (
                      <button onClick={() => apply(plan.unlink)}>
                        {t("연결 해제 후 삭제")}
                      </button>
                    )}
                    <button
                      className="pq-danger"
                      onClick={() => apply(plan.cascade)}
                    >
                      {t("연결된 조합도 모두 삭제")}
                    </button>
                  </>
                ) : (
                  <button
                    className="pq-danger"
                    onClick={() => apply(plan.next ?? plan.unlink)}
                  >
                    {t("삭제")}
                  </button>
                ))}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
