// Reserve explicit IDs before filling gaps. Review targets refer to these IDs,
// including those of disabled rows and rows later in the list.
/**
 * @template {{rowId?: string}} Row
 * @param {readonly Row[]} rows
 */
export function identifyRows(rows) {
  const used = new Set(rows.map((row) => row.rowId));
  return rows.map((row, i) => {
    if (row.rowId !== undefined) return { ...row };
    const base = "r" + i;
    let rowId = base;
    for (let suffix = 1; used.has(rowId); suffix++) rowId = base + "-" + suffix;
    used.add(rowId);
    return { ...row, rowId };
  });
}
