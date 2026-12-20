/** @param {unknown} reason @param {string} fallback */
export function asError(reason, fallback) {
  if (reason instanceof Error && reason.message) return reason;
  return new Error(
    typeof reason === "string" && reason.trim() ? reason : fallback,
    { cause: reason },
  );
}
