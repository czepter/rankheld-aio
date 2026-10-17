/**
 * "Why did keyword X change between day A and day B?" — measurement problem or
 * real SERP movement. Pure, so the admin tool and its tests share one rule.
 */
import type { SerpMeasurementStatus } from "./serp-measurement";

/** Largest position swing among complete measurements still called stable. */
export const STABLE_POSITION_SPREAD = 3;
/** Fewer complete measurements than this cannot tell the two causes apart. */
export const MIN_OK_MEASUREMENTS = 3;

export type SerpDiagnosisVerdict =
  | "measurement_issue"
  | "serp_movement"
  | "mixed"
  | "stable"
  | "insufficient_data";

export type SerpTimelineEntry = {
  date: string;
  status: SerpMeasurementStatus;
  /** Own best position; null = not found within the fetched depth OR unknown. */
  position: number | null;
  depth_fetched: number | null;
  depth_requested: number | null;
  error_code: string | null;
  failed_pages: number[];
};

export type SerpDiagnosis = {
  measurements: {
    ok: number;
    partial: number;
    failed: number;
    empty: number;
    unknown_legacy: number;
  };
  verdict: SerpDiagnosisVerdict;
  reasons: string[];
  valid_position_series: { date: string; position: number }[];
};

/**
 * Verdict rule, restricted to what moved inside the window:
 *
 * - complete (`ok`) measurements are the only ones whose absent domain means
 *   "not ranking". They are STABLE when every ranked position lies within
 *   `STABLE_POSITION_SPREAD` of the others and they never flip between ranked
 *   and not-ranked.
 * - an incomplete day (partial/failed/empty) is a MEASUREMENT artefact when it
 *   shows the keyword as gone (position null) or off the complete baseline by
 *   more than the spread; a partial that found the domain where it always is
 *   is harmless.
 *
 *   measurement_issue  incomplete-day artefacts, complete measurements stable
 *   serp_movement      complete measurements themselves moved
 *   mixed              both
 *   stable             neither — nothing to explain (not in the original spec's
 *                      list, but "serp_movement" for a flat keyword would lie)
 *   insufficient_data  fewer than MIN_OK_MEASUREMENTS complete measurements;
 *                      pre-diagnostics (`unknown_legacy`) days never count.
 */
export function diagnoseTimeline(
  timeline: readonly SerpTimelineEntry[],
): SerpDiagnosis {
  const sorted = [...timeline].sort((a, b) => a.date.localeCompare(b.date));
  const measurements = {
    ok: 0,
    partial: 0,
    failed: 0,
    empty: 0,
    unknown_legacy: 0,
  };
  for (const entry of sorted) measurements[entry.status] += 1;

  const valid_position_series = sorted
    .filter(
      (e) =>
        e.position !== null && (e.status === "ok" || e.status === "partial"),
    )
    .map((e) => ({ date: e.date, position: e.position as number }));

  if (measurements.ok < MIN_OK_MEASUREMENTS) {
    const reasons = [
      `Nur ${measurements.ok} vollständige (ok) Messung(en) im Fenster, mindestens ${MIN_OK_MEASUREMENTS} nötig`,
    ];
    if (measurements.unknown_legacy > 0) {
      reasons.push(
        `${measurements.unknown_legacy} Messung(en) stammen aus der Zeit vor der Messdiagnose und gelten als unbestimmt`,
      );
    }
    return {
      measurements,
      verdict: "insufficient_data",
      reasons,
      valid_position_series,
    };
  }

  const okEntries = sorted.filter((e) => e.status === "ok");
  const okRanked = okEntries
    .map((e) => e.position)
    .filter((p): p is number => p !== null);
  const okFlips = okRanked.length > 0 && okRanked.length < okEntries.length;
  const spread =
    okRanked.length > 0 ? Math.max(...okRanked) - Math.min(...okRanked) : 0;
  const okMoved = okFlips || spread > STABLE_POSITION_SPREAD;

  // Baseline for judging incomplete days: median of the complete positions.
  const baseline =
    okRanked.length > 0
      ? [...okRanked].sort((a, b) => a - b)[Math.floor(okRanked.length / 2)]!
      : null;

  const incomplete = sorted.filter(
    (e) => e.status !== "ok" && e.status !== "unknown_legacy",
  );
  const artefacts = incomplete.filter((e) => {
    if (e.position === null) return baseline !== null;
    return (
      baseline !== null &&
      Math.abs(e.position - baseline) > STABLE_POSITION_SPREAD
    );
  });
  // Days that fail while the complete measurements say "never ranked" are not
  // artefacts of a movement either: nothing was lost.
  const measurementIssue = artefacts.length > 0;

  const verdict: SerpDiagnosisVerdict =
    measurementIssue && okMoved
      ? "mixed"
      : measurementIssue
        ? "measurement_issue"
        : okMoved
          ? "serp_movement"
          : "stable";

  const reasons: string[] = [];
  if (measurementIssue) {
    const nullDays = sorted.filter((e) => e.position === null);
    const incompleteNull = nullDays.filter(
      (e) => e.status !== "ok" && e.status !== "unknown_legacy",
    );
    const failedPages = [
      ...new Set(
        incompleteNull
          .filter((e) => e.status === "partial")
          .flatMap((e) => e.failed_pages),
      ),
    ].sort((a, b) => a - b);
    reasons.push(
      `${incompleteNull.length} von ${nullDays.length} Messungen mit Position null waren nicht vollständig (partial/failed/empty)` +
        (failedPages.length > 0
          ? ` (failed_pages=[${failedPages.join(",")}])`
          : ""),
    );
    const codes = [
      ...new Set(
        incomplete.map((e) => e.error_code).filter((c): c is string => !!c),
      ),
    ];
    if (codes.length > 0) reasons.push(`Fehlercodes: ${codes.join(", ")}`);
  }
  if (okMoved) {
    reasons.push(
      okFlips
        ? "Vollständige Messungen wechseln zwischen rankend und nicht rankend"
        : `Vollständige Messungen schwanken um ${spread} Positionen (${Math.min(...okRanked)} bis ${Math.max(...okRanked)})`,
    );
  } else {
    reasons.push(
      `Vollständige Messungen sind stabil (Schwankung ${spread} Positionen, Grenze ${STABLE_POSITION_SPREAD})`,
    );
  }

  return { measurements, verdict, reasons, valid_position_series };
}
