// Selection values are positions in a single, newest-first snapshot.
export function compareRuns(items, first, second) {
  const a = items[first],
    b = items[second];
  if (!a || !b || a === b) return null;
  const diff = {};
  for (const key of [
    "total",
    "completed",
    "manual",
    "auto",
    "unfinished",
    "ms",
  ])
    diff[key] = b[key] - a[key];
  if (a.mode || b.mode)
    diff.transferred = (b.transferred ?? 0) - (a.transferred ?? 0);
  const steps =
    a.total === b.total
      ? a.steps.map((step, i) => ({ a: step, b: b.steps[i] }))
      : null;
  return { a, b, diff, steps };
}
