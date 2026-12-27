import { HOLD, MAX_TURNS } from "./wire.js";
import { t } from "./i18n.js";
import { reviewAfter } from "./progress.js";

// A read-only projection. Only the server can reserve capacity.
export function watchCapacity(sessions, id, update) {
  let ref,
    unsubscribe,
    disposed = false;
  function report(value) {
    if (!disposed) update(value);
  }
  try {
    ref = sessions.retain(id, { source: "prompt-queue" });
    Promise.resolve(ref.ready)
      .then((binding) => {
        if (disposed || binding.sessionId !== id) return;
        const inbox = binding.session.projections.faceOf("inbox");
        function read() {
          try {
            const pending = inbox.getSnapshot()?.["next-turn"];
            report(Array.isArray(pending) ? pending.length : null);
          } catch {
            report(null);
          }
        }
        unsubscribe = inbox.subscribe(read);
        read();
      })
      .catch(() => report(null));
  } catch {
    report(null);
  }
  return () => {
    disposed = true;
    try {
      unsubscribe?.();
    } finally {
      ref?.release();
    }
  };
}

export function admission(plan, advanced, waiting, free) {
  const items = plan?.items ?? [];
  const count = items.length;
  const available =
    free ??
    (Number.isSafeInteger(waiting) ? Math.max(0, MAX_TURNS - waiting) : null);
  const guided = items.some((item, i) => item.group || reviewAfter(items, i));
  const shortage = available !== null && count > available;
  const blocked = (!advanced && guided) || shortage;
  return {
    count,
    available,
    shortage,
    blocked,
    label: plan?.inputKeys
      ? t("실행 입력")
      : advanced
        ? t("고급 실행 시작 · {}턴", count)
        : t("기본 큐에 {}턴 추가", count),
    detail:
      !advanced && guided
        ? t("검토 지점이나 조건부 반복이 있습니다. 고급 실행을 선택하세요.")
        : shortage
          ? t(
              "남은 자리 {}턴 · 필요한 자리 {}턴. 일부만 추가하지 않습니다.",
              available,
              count,
            )
          : advanced
            ? guided
              ? t("검토·조건 설정 적용")
              : ""
            : available === null
              ? t("등록 시 대기열 용량을 다시 확인합니다.")
              : t(
                  "대기 {}턴 · 추가 {}턴 · 등록 후 여유 {}턴",
                  waiting,
                  count,
                  available - count,
                ),
  };
}

const known = new Set([
  "pending",
  "busy",
  "host",
  "cursor",
  "followed",
  "manual",
  "review",
  "recovery",
  "cancelling",
  "cancelled",
  "storage",
  "closed",
  "load",
  "partial",
  "sequence",
  "conflict",
  "unmatched",
  "unfinished",
  "interrupted",
  "missingFinal",
  "unavailable",
  "owned",
  "ready",
  "completed",
  "unknown",
  "capacity",
  "guided",
  "wake",
]);
export function reasonCode(state) {
  if (state.reason === HOLD.review) return "review";
  if (state.reason === HOLD.manual) return "manual";
  if (state.reason === HOLD.cancelling) return "cancelling";
  if (state.reason === HOLD.recovery) return "recovery";
  return known.has(state.cause) ? state.cause : "unknown";
}
export function diagnostic(mode, step, reason) {
  return {
    mode: mode === "native" ? "native" : "advanced",
    step: Number.isSafeInteger(step) && step > 0 ? step : 0,
    reason: known.has(reason) ? reason : "unknown",
  };
}
export function causeLabel(code) {
  switch (code) {
    case "pending":
      return t("다른 요청이 대기 중입니다. 대기열을 확인하세요.");
    case "followed":
      return t("다른 턴이 시작됐습니다. 종료 후 재개하세요.");
    case "busy":
      return t("현재 턴이 끝난 뒤 실행하세요.");
    case "cursor":
      return t(
        "준비 중 세션 기록이 바뀌어 전송하지 않았습니다. 확인 후 재개하세요.",
      );
    case "host":
      return t("DSH 세션 상태를 확인한 뒤 다시 시도하세요.");
    default:
      return "";
  }
}
