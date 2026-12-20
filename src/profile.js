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

export const profileLimit = 2 * 1024 * 1024;

// The first save replaces "initial" with a 36-byte UUID. Use the same
// stored shape for import preflight and for the host's atomic write.
/**
 * @param {{library: readonly object[], list: readonly object[], combos: readonly object[]}} doc
 * @param {string} [revision]
 */
export function serializeProfile(doc, revision = "0".repeat(36)) {
  const body = JSON.stringify({
    schema: 2,
    revision,
    library: doc.library,
    list: doc.list,
    combos: doc.combos,
  });
  return new TextEncoder().encode(body).byteLength <= profileLimit
    ? body
    : null;
}

// JSON omits optional object fields that are still undefined in the editor.
// Array positions, unlike object properties, survive serialization.
/** @param {object} value */
export function storedKeys(value) {
  if (Array.isArray(value)) return Object.keys(value);
  return Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .map(([key]) => key);
}
