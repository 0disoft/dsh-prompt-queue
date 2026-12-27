import { t } from "./i18n.js";
export function taskLabel(item, inline = false) {
  const { task, origin } = item;
  if (!origin) return "";
  const row = origin.row + t("행");
  const iteration = origin.iteration + t("회차");
  const list = task?.list ?? t("목록 ") + origin.part;
  const title = task?.title?.trim();
  if (inline) {
    const duplicate =
      !title ||
      title === list ||
      title === item.text?.trim() ||
      title === list + " · " + origin.row;
    return [list, row, duplicate ? null : title, iteration]
      .filter(Boolean)
      .join(" · ");
  }
  return [list, row, (task?.title ?? "") + " " + iteration].join(" / ");
}
// Moves operate on contiguous blocks, but removal covers the entire reservation.
export function batchRemovalLabels(pending) {
  const counts = new Map();
  for (const { batch } of pending) {
    if (batch) counts.set(batch, (counts.get(batch) ?? 0) + 1);
  }
  return new Map(
    [...counts].map(([batch, count]) => [
      batch,
      t("예약 제거") + " · " + count + t("턴"),
    ]),
  );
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
export function reviewAfter(items, index) {
  return index < items.length - 1 && !!items[index].review;
}
export function summary(items) {
  const labels = items.flatMap((item, i) =>
    reviewAfter(items, i)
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
