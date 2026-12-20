export function taskLabel(item) {
  const { task, origin } = item;
  if (!origin) return "";
  return [
    task?.list ?? "목록 " + origin.part,
    origin.row + "행",
    (task?.title ?? "") + " " + origin.iteration + "회차",
  ].join(" / ");
}
export function nextReview(current, pending) {
  const item = current?.review ? current : pending.find((x) => x.review);
  if (!item) return "다음 검토 없음";
  return (
    "다음 검토 · " +
    (item.reviewName ? item.reviewName + " · " : "") +
    (taskLabel(item) || "추가 지시") +
    " 후"
  );
}
export function summary(items) {
  const labels = items.flatMap((item, i) =>
    item.review
      ? [i + 1 + "턴 후" + (item.reviewName ? " " + item.reviewName : "")]
      : [],
  );
  return "최대 " + items.length + "턴 · 검토 " + (labels.join(", ") || "없음");
}
