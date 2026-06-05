import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

type NumberLike = number | string | null | undefined;

export type UnassignedKeywordTotalRow = {
  projectGscPropertyId: number;
  date: string;
  country?: string | null;
  clicks: NumberLike;
  impressions: NumberLike;
};

export type UnassignedKeywordPageTotalRow = {
  projectGscPropertyId: number;
  date: string;
  pageId?: number | null;
  pageUrl: string;
  clicks: NumberLike;
  impressions: NumberLike;
};

export type MaterializedUnassignedKeywordDailyRow = {
  projectId: number;
  projectGscPropertyId: number;
  date: string;
  country: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: null;
};

export type MaterializedUnassignedKeywordPageDailyRow = {
  projectId: number;
  projectGscPropertyId: number;
  date: string;
  pageId: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: null;
};

export {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
};

function toNumber(value: NumberLike) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function roundCtr(clicks: number, impressions: number) {
  return impressions > 0 ? Math.round((clicks / impressions) * 10000) / 10000 : 0;
}

function dailyKey(row: {
  projectGscPropertyId: number;
  date: string;
  country?: string | null;
}) {
  return [
    row.projectGscPropertyId,
    row.date,
    row.country ?? UNASSIGNED_KEYWORD_COUNTRY_ALL,
  ].join(":");
}

function pageDailyKey(row: {
  projectGscPropertyId: number;
  date: string;
  pageUrl: string;
}) {
  return [row.projectGscPropertyId, row.date, row.pageUrl].join(":");
}

export function buildUnassignedKeywordDailyRows(args: {
  projectId: number;
  totalRows: UnassignedKeywordTotalRow[];
  assignedRows: UnassignedKeywordTotalRow[];
}): MaterializedUnassignedKeywordDailyRow[] {
  const assignedByKey = new Map<string, { clicks: number; impressions: number }>();

  for (const row of args.assignedRows) {
    const key = dailyKey(row);
    const existing = assignedByKey.get(key) ?? { clicks: 0, impressions: 0 };

    existing.clicks += toNumber(row.clicks);
    existing.impressions += toNumber(row.impressions);
    assignedByKey.set(key, existing);
  }

  return args.totalRows
    .map((row) => {
      const assigned = assignedByKey.get(dailyKey(row)) ?? {
        clicks: 0,
        impressions: 0,
      };
      const clicks = Math.max(0, toNumber(row.clicks) - assigned.clicks);
      const impressions = Math.max(
        0,
        toNumber(row.impressions) - assigned.impressions,
      );

      return {
        projectId: args.projectId,
        projectGscPropertyId: row.projectGscPropertyId,
        date: row.date,
        country: row.country ?? UNASSIGNED_KEYWORD_COUNTRY_ALL,
        clicks,
        impressions,
        ctr: roundCtr(clicks, impressions),
        position: null,
      };
    })
    .filter((row) => row.clicks > 0 || row.impressions > 0)
    .sort((a, b) => {
      const dateComparison = a.date.localeCompare(b.date);
      if (dateComparison !== 0) return dateComparison;
      return a.country.localeCompare(b.country);
    });
}

export function buildUnassignedKeywordPageDailyRows(args: {
  projectId: number;
  totalRows: UnassignedKeywordPageTotalRow[];
  assignedRows: UnassignedKeywordPageTotalRow[];
}): MaterializedUnassignedKeywordPageDailyRow[] {
  const assignedByKey = new Map<string, { clicks: number; impressions: number }>();

  for (const row of args.assignedRows) {
    const key = pageDailyKey(row);
    const existing = assignedByKey.get(key) ?? { clicks: 0, impressions: 0 };

    existing.clicks += toNumber(row.clicks);
    existing.impressions += toNumber(row.impressions);
    assignedByKey.set(key, existing);
  }

  return args.totalRows
    .map((row) => {
      const assigned = assignedByKey.get(pageDailyKey(row)) ?? {
        clicks: 0,
        impressions: 0,
      };
      const clicks = Math.max(0, toNumber(row.clicks) - assigned.clicks);
      const impressions = Math.max(
        0,
        toNumber(row.impressions) - assigned.impressions,
      );

      return {
        projectId: args.projectId,
        projectGscPropertyId: row.projectGscPropertyId,
        date: row.date,
        pageId: row.pageId ?? null,
        pageUrl: row.pageUrl,
        clicks,
        impressions,
        ctr: roundCtr(clicks, impressions),
        position: null,
      };
    })
    .filter((row) => row.clicks > 0 || row.impressions > 0)
    .sort((a, b) => {
      const dateComparison = a.date.localeCompare(b.date);
      if (dateComparison !== 0) return dateComparison;
      return a.pageUrl.localeCompare(b.pageUrl);
    });
}
