/** @param {unknown} reason @param {string} fallback */
export function asError(reason, fallback) {
  if (reason instanceof Error && reason.message) return reason;
  return new Error(
    typeof reason === "string" && reason.trim() ? reason : fallback,
    { cause: reason },
  );
}

// DSH subscriptions and release handles are synchronous. A broken disposer
// must not prevent the remaining disposers or the journal finalization.
export function cleanupReport() {
  /** @type {string[]} */
  const failures = [];
  return {
    /** @param {string} label @param {() => void} release */
    attempt(label, release) {
      try {
        release();
      } catch (reason) {
        failures.push(label + " · " + asError(reason, "원인 미상").message);
      }
    },
    get notice() {
      return failures.length ? "실행 정리 실패 · " + failures.join(" / ") : "";
    },
  };
}
