import { t } from "./i18n.js";
/**
 * @typedef {{name:string, rowId?:string, partId?:string, partEnd?:boolean, iteration?:number}} Gate
 * @typedef {{id:string, name:string, rows:{rowId?:string}[], gates?:Gate[]}} List
 * @typedef {{name:string, parts:(string|{ref:string})[], partIds:string[], gates?:Gate[]}} Combo
 */

// Resolve each side against its own rows and occurrences, including repeated lists.
/**
 * @param {List | Combo} preset
 * @param {List[]} lists
 * @param {{id:string,title:string}[]} [sources]
 */
export function describeGates(preset, lists, sources = []) {
  if (!preset.gates?.length) return t("검토 지점 없음");
  return preset.gates
    .map((gate) => {
      let label = t("검토 · ") + gate.name + " · ";
      let list;
      if ("parts" in preset) {
        const index = preset.partIds.findIndex((id) => id === gate.partId);
        const part = preset.parts[index];
        const source =
          typeof part === "object" && sources.find((s) => s.id === part.ref);
        list = source
          ? { name: source.title, rows: [{ rowId: "r0" }] }
          : lists.find((p) => p.id === part);
        if (!list) return label + t("대상 없음");
        label += index + 1 + t("번째 목록 ") + list.name + " / ";
        if (gate.partEnd) return label + t("목록 끝");
      } else list = preset;
      const row = list.rows.findIndex((r) => r.rowId === gate.rowId);
      if (row < 0) return label + t("대상 없음");
      return (
        label +
        (row + 1) +
        t("행 ") +
        (gate.iteration === undefined ? t("끝") : gate.iteration + t("회차"))
      );
    })
    .join("\n");
}

// A fixed first iteration stays distinct from the row end if repeats grow again.
/**
 * @param {{rowId?:string, partId?:string, repeat:number}} row
 * @param {Gate[]} gates
 */
export function showIterations(row, gates) {
  return (
    row.repeat > 1 ||
    gates.some(
      (gate) =>
        gate.iteration === 1 &&
        gate.rowId === row.rowId &&
        gate.partId === row.partId,
    )
  );
}
