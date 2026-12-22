import { t } from "./i18n.js";
import { MAX_TURNS } from "./wire.js";
import { showIterations } from "./review-targets.js";
import { resolvePreset } from "./library.js";

export function Gates({ preset, library, list, change }) {
  const gates = preset.gates ?? [];
  let rows;
  try {
    rows = resolvePreset({ ...preset, gates: [] }, library, list).rows;
  } catch {
    rows = [];
  }
  const options = [];
  let turn = 0;
  for (const [index, row] of rows.entries()) {
    if (turn + row.repeat > MAX_TURNS) break;
    const prefix =
      (row.part ? row.part + ". " + row.task.list + " / " : "") +
      row.rowNumber +
      t("행 · ") +
      row.task.title;
    const target = { rowId: row.rowId, partId: row.partId };
    const iterations = showIterations(row, gates);
    for (let i = 1; i <= row.repeat; i++) {
      turn++;
      if (iterations)
        options.push({
          ...target,
          iteration: i,
          label: turn + t("턴 · ") + prefix + " " + i + t("회차"),
        });
    }
    options.push({ ...target, label: turn + t("턴 · ") + prefix + t(" 끝") });
    if (row.partId && row.partId !== rows[index + 1]?.partId)
      options.push({
        partEnd: true,
        partId: row.partId,
        label:
          turn + t("턴 · ") + row.part + ". " + row.task.list + t(" 목록 끝"),
      });
  }
  function gate(name, { rowId, partId, iteration, partEnd }) {
    return { name, rowId, partId, iteration, partEnd };
  }
  function add() {
    const target =
      options.find(
        (o) =>
          o.iteration === undefined &&
          !gates.some(
            (g) =>
              g.rowId === o.rowId &&
              g.partId === o.partId &&
              g.iteration === undefined,
          ),
      ) ?? options[0];
    change({
      gates: [...gates, gate(t("검토 ") + (gates.length + 1), target)],
    });
  }
  return (
    <section className="pq-gates">
      <strong>
        {t("검토 지점 ·")} {gates.length}
        {t("개")}
      </strong>
      <p>
        {t(
          "저장하면 다음 실행에도 적용됩니다. 행 끝은 반복 횟수를 바꿔도 마지막 반복을 따라갑니다.",
        )}
      </p>
      {preset.parts ? (
        <p>
          {t(
            "목록 끝은 마지막 활성 행을 따라갑니다. 연결된 목록의 검토도 함께 적용됩니다.",
          )}
        </p>
      ) : null}
      {gates.map((g, i) => {
        const index = options.findIndex(
          (o) =>
            o.rowId === g.rowId &&
            o.partId === g.partId &&
            o.iteration === g.iteration,
        );
        const update = (next) => change({ gates: gates.with(i, next) });
        return (
          <div className="pq-gate" key={i}>
            <input
              aria-label={i + 1 + t("번 검토 이름")}
              maxLength={80}
              value={g.name}
              onChange={(e) => update({ ...g, name: e.target.value })}
            />
            <select
              aria-label={i + 1 + t("번 검토 대상")}
              value={index}
              onChange={(e) =>
                update(gate(g.name, options[Number(e.target.value)]))
              }
            >
              {index < 0 && (
                <option value={-1} disabled>
                  {t("대상 없음 · 다시 지정하세요")}
                </option>
              )}
              {options.map((o, j) => (
                <option key={j} value={j}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              className="pq-danger"
              aria-label={i + 1 + t("번 검토 삭제")}
              onClick={() => change({ gates: gates.toSpliced(i, 1) })}
            >
              {t("검토 삭제")}
            </button>
          </div>
        );
      })}
      <button disabled={!options.length || gates.length >= 100} onClick={add}>
        {t("＋ 검토 지점")}
      </button>
    </section>
  );
}
