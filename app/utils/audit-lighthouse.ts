/*
 * What the Performance tab of an audit run shows: the findings counted over the
 * measured pages, and the numbers above them.
 */
import {
  mergeFindings,
  type FailedGroups,
  type LighthouseRating,
  type MergedFinding,
} from "~~/shared/utils/lighthouse";
import type {
  AuditLighthouseReason,
  AuditLighthouseStatus,
  AuditLighthouseSummary,
  LighthouseDevice,
  LighthouseFailedAudit,
  LighthouseMetrics,
  LighthouseScores,
} from "~~/shared/types/lighthouse";

export type AuditMeasurement = {
  id: string;
  status: AuditLighthouseStatus;
  measuredAt: string | null;
  lighthouseVersion: string | null;
  runDurationMs: number | null;
  errorMessage: string | null;
  hasPayload: boolean;
  scores: LighthouseScores | null;
  metrics: LighthouseMetrics | null;
  ratings: Partial<Record<keyof LighthouseMetrics, LighthouseRating>>;
  /** `null`: measured, but the findings were not stored. */
  failedAudits: FailedGroups;
};

export type AuditLighthousePage = {
  auditPageId: number;
  url: string;
  reason: AuditLighthouseReason;
  pattern: string | null;
  mobile: AuditMeasurement | null;
  desktop: AuditMeasurement | null;
};

export type AuditLighthouseData = {
  enabled: boolean;
  summary: AuditLighthouseSummary;
  pages: AuditLighthousePage[];
  failures: Array<{
    url: string;
    device: LighthouseDevice;
    errorMessage: string | null;
    runDurationMs: number | null;
  }>;
};

/** A measurement whose findings can be counted. */
const known = (measurement: AuditMeasurement | null) =>
  measurement?.status === "done" && measurement.failedAudits != null;

export type DeviceReach = {
  /** Pages that have the finding. */
  affected: number;
  /** Pages whose findings are known; the others do not count. */
  total: number;
  /** Mean over the pages where Lighthouse names a saving. */
  savingsMs: number | null;
  savingsBytes: number | null;
};

export type AuditFindingPage = {
  auditPageId: number;
  url: string;
  /** "unavailable": nothing known for this device; null: passed. */
  mobile: LighthouseFailedAudit | "unavailable" | null;
  desktop: LighthouseFailedAudit | "unavailable" | null;
};

export type AuditFinding = Pick<
  MergedFinding,
  "id" | "category" | "title" | "description"
> & {
  mobile: DeviceReach;
  desktop: DeviceReach;
  pages: AuditFindingPage[];
};

const mean = (values: number[]) =>
  values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;

/** Sorted by the pages affected, then by the mean saving. */
export function auditFindings(pages: AuditLighthousePage[]): AuditFinding[] {
  const perPage = pages.map((page) => ({
    page,
    findings: new Map(
      mergeFindings({
        mobile: known(page.mobile) ? page.mobile!.failedAudits : null,
        desktop: known(page.desktop) ? page.desktop!.failedAudits : null,
      }).map((finding) => [finding.id, finding]),
    ),
  }));
  const all = new Map(
    perPage.flatMap(({ findings }) => [...findings.entries()]),
  );

  const result = [...all.values()].map((finding): AuditFinding => {
    const reach = (device: LighthouseDevice): DeviceReach => {
      const hits = perPage.flatMap(
        ({ findings }) => findings.get(finding.id)?.[device] ?? [],
      );
      return {
        affected: hits.length,
        total: pages.filter((page) => known(page[device])).length,
        savingsMs: mean(
          hits.flatMap((hit) => (hit.savingsMs ? [hit.savingsMs] : [])),
        ),
        savingsBytes: mean(
          hits.flatMap((hit) => (hit.savingsBytes ? [hit.savingsBytes] : [])),
        ),
      };
    };
    return {
      id: finding.id,
      category: finding.category,
      title: finding.title,
      description: finding.description,
      mobile: reach("mobile"),
      desktop: reach("desktop"),
      pages: perPage
        .filter(({ findings }) => findings.has(finding.id))
        .map(({ page, findings }) => {
          const on = (device: LighthouseDevice) =>
            known(page[device])
              ? (findings.get(finding.id)?.[device] ?? null)
              : ("unavailable" as const);
          return {
            auditPageId: page.auditPageId,
            url: page.url,
            mobile: on("mobile"),
            desktop: on("desktop"),
          };
        }),
    };
  });

  const affected = (finding: AuditFinding) =>
    finding.mobile.affected + finding.desktop.affected;
  const saved = (finding: AuditFinding, key: "savingsMs" | "savingsBytes") =>
    Math.max(finding.mobile[key] ?? 0, finding.desktop[key] ?? 0);
  return result.sort(
    (a, b) =>
      affected(b) - affected(a) ||
      saved(b, "savingsMs") - saved(a, "savingsMs") ||
      saved(b, "savingsBytes") - saved(a, "savingsBytes") ||
      a.title.localeCompare(b.title),
  );
}

export function auditTotals(data: AuditLighthouseData) {
  const measurements = data.pages.flatMap((page) =>
    [page.mobile, page.desktop].flatMap((one) => one ?? []),
  );
  const mobileDone = data.pages.flatMap((page) =>
    page.mobile?.status === "done" ? [page.mobile] : [],
  );
  const metric = (key: "lcp" | "tbt") =>
    mean(mobileDone.flatMap((one) => one.metrics?.[key] ?? []));
  const open = data.pages.filter((page) =>
    [page.mobile, page.desktop].some((one) => one?.status === "pending"),
  );
  return {
    pages: data.pages.length,
    measuredPages: data.pages.filter(
      (page) =>
        !open.includes(page) &&
        (page.mobile?.status === "done" || page.desktop?.status === "done"),
    ).length,
    openPages: open.length,
    measurements: measurements.length,
    finished: measurements.filter((one) => one.status !== "pending").length,
    openMeasurements: measurements.filter((one) => one.status === "pending")
      .length,
    mobileDone: mobileDone.length,
    desktopDone: data.pages.filter((page) => page.desktop?.status === "done")
      .length,
    mobileKnown: data.pages.filter((page) => known(page.mobile)).length,
    desktopKnown: data.pages.filter((page) => known(page.desktop)).length,
    lcp: metric("lcp"),
    tbt: metric("tbt"),
  };
}

/** The findings of one measurement, however many categories. */
export const findingCount = (measurement: AuditMeasurement | null) =>
  known(measurement)
    ? measurement!.failedAudits!.reduce(
        (sum, group) => sum + group.audits.length,
        0,
      )
    : null;
