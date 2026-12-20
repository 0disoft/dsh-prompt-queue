/**
 * @typedef {{name:string, rowId?:string, partId?:string, partEnd?:boolean, iteration?:number}} Gate
 * @typedef {{id:string, name:string, rows:{rowId?:string}[], gates?:Gate[]}} List
 * @typedef {{name:string, parts:string[], partIds:string[], gates?:Gate[]}} Combo
 */

// Resolve each side against its own rows and occurrences, including repeated lists.
/**
 * @param {List | Combo} preset
 * @param {List[]} lists
 */
export function describeGates(preset, lists) {
  if (!preset.gates?.length) return "검토 지점 없음";
  return preset.gates
    .map((gate) => {
      let label = "검토 · " + gate.name + " · ";
      let list;
      if ("parts" in preset) {
        const index = preset.partIds.findIndex((id) => id === gate.partId);
        list = lists.find((p) => p.id === preset.parts[index]);
        if (!list) return label + "대상 없음";
        label += index + 1 + "번째 목록 " + list.name + " / ";
        if (gate.partEnd) return label + "목록 끝";
      } else list = preset;
      const row = list.rows.findIndex((r) => r.rowId === gate.rowId);
      if (row < 0) return label + "대상 없음";
      return (
        label +
        (row + 1) +
        "행 " +
        (gate.iteration === undefined ? "끝" : gate.iteration + "회차")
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
