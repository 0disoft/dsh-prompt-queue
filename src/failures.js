import { t } from "./i18n.js";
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
        failures.push(label + " · " + asError(reason, t("원인 미상")).message);
      }
    },
    get notice() {
      return failures.length
        ? t("실행 정리 실패 · ") + failures.join(" / ")
        : "";
    },
  };
}

// Bound only the cancellation acknowledgement. Never retry the RPC or
// infer that a missing reply means that the host stopped the turn.
/**
 * @param {PromiseLike<{ok:boolean}>} reply
 * @param {AbortSignal} signal
 */
export async function waitForCancellation(reply, signal) {
  /** @type {() => void} */
  let cleanup = () => {};
  /** @type {Promise<never>} */
  const interrupted = new Promise((_, reject) => {
    const abort = () => reject(signal.reason);
    const timer = setTimeout(
      () => reject(new DOMException(t("취소 응답 시간 초과"), "TimeoutError")),
      15000,
    );
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
  });
  try {
    return await Promise.race([reply, interrupted]);
  } finally {
    cleanup();
  }
}
