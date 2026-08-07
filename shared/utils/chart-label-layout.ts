/**
 * Endpoint-label declutter for line charts: given each label's natural y
 * (from its line's last data point), returns adjusted y positions that
 * never overlap and never leave [top, bottom] — no matter how many labels
 * tie at the same value (a common case: several domains at 0% visibility
 * land on the exact same y).
 *
 * A single top-to-bottom push (always move a label down until it clears
 * the previous one) fixes overlaps but has no ceiling: a run of ties near
 * the bottom edge pushes every later label further past the box with
 * nothing to stop it. Running the push from both directions and averaging
 * keeps each run of overlapping labels centred on where its values
 * actually sit. The final clamp guarantees the result fits even when there
 * are simply too many labels for full spacing — it compresses uniformly
 * rather than letting any one label escape.
 */
export function layoutChartLabels<T extends { y: number }>(
  labels: readonly T[],
  bounds: { top: number; bottom: number },
  minGap: number,
): T[] {
  const sorted = [...labels].sort((a, b) => a.y - b.y);
  if (sorted.length === 0) return sorted;

  const forward = sorted.map((label) => label.y);
  for (let i = 1; i < forward.length; i += 1) {
    forward[i] = Math.max(
      forward[i] as number,
      (forward[i - 1] as number) + minGap,
    );
  }

  const backward = sorted.map((label) => label.y);
  for (let i = backward.length - 2; i >= 0; i -= 1) {
    backward[i] = Math.min(
      backward[i] as number,
      (backward[i + 1] as number) - minGap,
    );
  }

  const result = sorted.map((label, i) => ({
    ...label,
    y: ((forward[i] as number) + (backward[i] as number)) / 2,
  }));

  const first = result[0] as T;
  const last = result[result.length - 1] as T;
  const naturalSpan = last.y - first.y;
  const availableSpan = bounds.bottom - bounds.top;

  if (naturalSpan > availableSpan) {
    const scale = availableSpan / naturalSpan;
    for (const label of result) {
      label.y = bounds.top + (label.y - first.y) * scale;
    }
  } else if (last.y > bounds.bottom || first.y < bounds.top) {
    const shift =
      last.y > bounds.bottom ? bounds.bottom - last.y : bounds.top - first.y;
    for (const label of result) {
      label.y += shift;
    }
  }

  return result;
}
