import { t } from "./i18n.js";
export function taskLabel(item) {
  const { task, origin } = item;
  if (!origin) return "";
  return [
    task?.list ?? t("목록 ") + origin.part,
    origin.row + t("행"),
    (task?.title ?? "") + " " + origin.iteration + t("회차"),
  ].join(" / ");
}
export function nextReview(current, pending) {
  if (!pending.length) return t("다음 검토 없음");
  const item = current?.review
    ? current
    : pending.slice(0, -1).find((x) => x.review);
  if (!item) return t("다음 검토 없음");
  const target =
    (item.reviewName ? item.reviewName + " · " : "") +
    (taskLabel(item) || t("추가 지시"));
  return t("다음 검토 · {} 후", target);
}
export function summary(items) {
  const labels = items.flatMap((item, i) =>
    item.review && i < items.length - 1
      ? [i + 1 + t("턴 후") + (item.reviewName ? " " + item.reviewName : "")]
      : [],
  );
  return (
    t("최대 ") +
    items.length +
    t("턴 · 검토 ") +
    (labels.join(", ") || t("없음"))
  );
}
