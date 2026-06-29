type MetricValue = number | string | null | undefined;

export type ProjectDailyPerformanceMetricRow = {
  date?: string | Date | null;
  clicks?: MetricValue;
  impressions?: MetricValue;
  position?: MetricValue;
};

export type ProjectDailyPerformanceDriverInputRow =
  ProjectDailyPerformanceMetricRow & {
    pageId?: number | null;
    pageUrl?: string | null;
    query: string;
  };

export type ProjectDailyPerformanceUnassignedInputRow =
  ProjectDailyPerformanceMetricRow;

export type ProjectDailyPerformanceDetailsInput = {
  baselineDailyRows: readonly ProjectDailyPerformanceMetricRow[];
  baselineDriverRows: readonly ProjectDailyPerformanceDriverInputRow[];
  baselineUnassignedRows: readonly ProjectDailyPerformanceUnassignedInputRow[];
  dailyRows: readonly ProjectDailyPerformanceMetricRow[];
  date: string;
  driverRows: readonly ProjectDailyPerformanceDriverInputRow[];
  unassignedRows: readonly ProjectDailyPerformanceUnassignedInputRow[];
};

export type ProjectDailyPerformanceSummary = {
  clicks: number;
  clicksDelta7d: number;
  impressions: number;
  impressionsDelta7d: number;
  ctr: number;
  position: number | null;
};

export type ProjectDailyPerformanceDriverRow = {
  query: string;
  pageId: number | null;
  pageUrl: string | null;
  clicks: number;
  clicksDelta7d: number;
  impressions: number;
  impressionsDelta7d: number;
  ctr: number;
  position: number | null;
  isAnonymized: boolean;
};

export type ProjectDailyPerformanceDetails = {
  date: string;
  rows: ProjectDailyPerformanceDriverRow[];
  summary: ProjectDailyPerformanceSummary;
};

type MetricBucket = {
  clicks: number;
  dateKeys: Set<string>;
  impressions: number;
  positionWeightTotal: number;
  weightedPositionTotal: number;
};

type DriverBucket = MetricBucket & {
  pageId: number | null;
  pageUrl: string | null;
  query: string;
};

const ANONYMIZED_QUERY_LABEL = "Anonymisierte Queries";

function toNumber(value: MetricValue): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: MetricValue): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function round(value: number, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function dateKey(value: string | Date | null | undefined) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function addMetricRow(
  bucket: MetricBucket,
  row: ProjectDailyPerformanceMetricRow,
) {
  const clicks = toNumber(row.clicks);
  const impressions = toNumber(row.impressions);
  const position = toNullableNumber(row.position);
  const key = dateKey(row.date);

  bucket.clicks += clicks;
  bucket.impressions += impressions;
  if (key) bucket.dateKeys.add(key);

  if (position !== null) {
    const weight = Math.max(impressions, 1);
    bucket.weightedPositionTotal += position * weight;
    bucket.positionWeightTotal += weight;
  }
}

function emptyMetricBucket(): MetricBucket {
  return {
    clicks: 0,
    dateKeys: new Set<string>(),
    impressions: 0,
    positionWeightTotal: 0,
    weightedPositionTotal: 0,
  };
}

function metricSummary(
  bucket: MetricBucket,
): Omit<
  ProjectDailyPerformanceSummary,
  "clicksDelta7d" | "impressionsDelta7d"
> {
  return {
    clicks: round(bucket.clicks),
    impressions: round(bucket.impressions),
    ctr:
      bucket.impressions > 0 ? round(bucket.clicks / bucket.impressions, 4) : 0,
    position:
      bucket.positionWeightTotal > 0
        ? round(bucket.weightedPositionTotal / bucket.positionWeightTotal, 2)
        : null,
  };
}

function averagedBucket(bucket: MetricBucket) {
  const divisor = Math.max(bucket.dateKeys.size, 1);

  return {
    clicks: bucket.clicks / divisor,
    impressions: bucket.impressions / divisor,
  };
}

function aggregateMetricRows(
  rows: readonly ProjectDailyPerformanceMetricRow[],
) {
  const bucket = emptyMetricBucket();

  for (const row of rows) {
    addMetricRow(bucket, row);
  }

  return bucket;
}

function driverKey(row: ProjectDailyPerformanceDriverInputRow) {
  return `${row.query}\u0000${row.pageUrl ?? ""}`;
}

function emptyDriverBucket(
  row: ProjectDailyPerformanceDriverInputRow,
): DriverBucket {
  return {
    ...emptyMetricBucket(),
    pageId: typeof row.pageId === "number" ? row.pageId : null,
    pageUrl: row.pageUrl ?? null,
    query: row.query,
  };
}

function aggregateDriverRows(
  rows: readonly ProjectDailyPerformanceDriverInputRow[],
) {
  const buckets = new Map<string, DriverBucket>();

  for (const row of rows) {
    const key = driverKey(row);
    const bucket = buckets.get(key) ?? emptyDriverBucket(row);
    addMetricRow(bucket, row);
    if (typeof row.pageId === "number") bucket.pageId = row.pageId;
    if (row.pageUrl) bucket.pageUrl = row.pageUrl;
    buckets.set(key, bucket);
  }

  return buckets;
}

function toDriverRow(
  bucket: DriverBucket,
  baselineBucket: MetricBucket | undefined,
): ProjectDailyPerformanceDriverRow {
  const current = metricSummary(bucket);
  const baseline = baselineBucket
    ? averagedBucket(baselineBucket)
    : { clicks: 0, impressions: 0 };

  return {
    query: bucket.query,
    pageId: bucket.pageId,
    pageUrl: bucket.pageUrl,
    clicks: current.clicks,
    clicksDelta7d: round(current.clicks - baseline.clicks),
    impressions: current.impressions,
    impressionsDelta7d: round(current.impressions - baseline.impressions),
    ctr: current.ctr,
    position: current.position,
    isAnonymized: false,
  };
}

function buildAnonymizedRow(
  rows: readonly ProjectDailyPerformanceUnassignedInputRow[],
  baselineRows: readonly ProjectDailyPerformanceUnassignedInputRow[],
): ProjectDailyPerformanceDriverRow | null {
  const bucket = aggregateMetricRows(rows);

  if (bucket.clicks <= 0 && bucket.impressions <= 0) return null;

  const current = metricSummary(bucket);
  const baseline = averagedBucket(aggregateMetricRows(baselineRows));

  return {
    query: ANONYMIZED_QUERY_LABEL,
    pageId: null,
    pageUrl: null,
    clicks: current.clicks,
    clicksDelta7d: round(current.clicks - baseline.clicks),
    impressions: current.impressions,
    impressionsDelta7d: round(current.impressions - baseline.impressions),
    ctr: current.ctr,
    position: current.position,
    isAnonymized: true,
  };
}

function sortDriverRows(
  rows: ProjectDailyPerformanceDriverRow[],
): ProjectDailyPerformanceDriverRow[] {
  return [...rows].sort(
    (left, right) =>
      right.clicks - left.clicks ||
      right.impressionsDelta7d - left.impressionsDelta7d ||
      right.impressions - left.impressions ||
      left.query.localeCompare(right.query, "de-DE"),
  );
}

export function aggregateProjectDailyPerformanceDetails(
  input: ProjectDailyPerformanceDetailsInput,
): ProjectDailyPerformanceDetails {
  const dailyBucket = aggregateMetricRows(input.dailyRows);
  const baselineDailyBucket = aggregateMetricRows(input.baselineDailyRows);
  const dailySummary = metricSummary(dailyBucket);
  const baselineDaily = averagedBucket(baselineDailyBucket);
  const driverBuckets = aggregateDriverRows(input.driverRows);
  const baselineDriverBuckets = aggregateDriverRows(input.baselineDriverRows);
  const rows = Array.from(driverBuckets.entries()).map(([key, bucket]) =>
    toDriverRow(bucket, baselineDriverBuckets.get(key)),
  );
  const anonymizedRow = buildAnonymizedRow(
    input.unassignedRows,
    input.baselineUnassignedRows,
  );

  if (anonymizedRow) {
    rows.push(anonymizedRow);
  }

  return {
    date: input.date,
    summary: {
      ...dailySummary,
      clicksDelta7d: round(dailySummary.clicks - baselineDaily.clicks),
      impressionsDelta7d: round(
        dailySummary.impressions - baselineDaily.impressions,
      ),
    },
    rows: sortDriverRows(rows),
  };
}
