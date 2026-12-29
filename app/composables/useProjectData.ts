import type { NuxtApp } from "#app";
import { pages as prototypePages } from "~/data/pages";
import { projects as prototypeProjects } from "~/data/projects";
import { queries as prototypeQueries } from "~/data/queries";
import { sitemaps as prototypeSitemaps } from "~/data/sitemaps";
import type { MaybeRefOrGetter } from "vue";
import type { SectionStatus } from "~/utils/section-state";
import { toValue } from "vue";
import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";
import type {
  SitemapListState,
  SitemapSearchConsole,
  SitemapSource,
} from "~~/shared/types/sitemap";
import { projectKeywordQueryId } from "~~/shared/utils/project-keyword-query-paths";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";

/** Mirrors ProjectSignals in server/services/projects/list.ts. */
export type ProjectSignals = {
  httpErrors: number;
  cwvPoor: number;
  sitemapMissing: number;
  asOf: string;
};

/** Mirrors ProjectCardStats in server/services/projects/list.ts. */
export type ProjectCardStats = {
  dailyClicks: number[];
  clicks28: number;
  clicksPrevious28: number | null;
  keywords: number;
  pages: number;
  competitors: number;
};

export type ProjectSummary = {
  id: string;
  name: string;
  domain: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
  avgCtr: number;
  verifiedAt: string;
  lastSyncAt?: string | null;
  propertyType?: string;
  status?: "verified" | "pending";
  actionLabel?: string;
  /** Absent for a property with no OnPage rollup in the last 30 days. */
  signals?: ProjectSignals | null;
  card?: ProjectCardStats;
  /** Whether the analytics areas are drawn and offer to connect. */
  analytics?: { visible: boolean; canConnect: boolean; connected: boolean };
  /** Whether the AI visibility area exists on this instance. */
  aiVisibility?: boolean;
  /** The caller's role. Sent only while `teams.enabled` is on. */
  role?: ProjectRole;
  /** The owner's name, sent together with `role`. */
  ownerName?: string;
  /** Same value for the same owner within one list, sent with `role`. */
  ownerKey?: string;
  /**
   * The team the property is in, when the caller owns or is in that team. Sent
   * with `role`.
   */
  team?: { cuid: string; name: string } | null;
};

export type QueryRow = {
  id: string;
  query: string;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
  targetPage: {
    id: string | null;
    url: string;
  } | null;
  targetStatus: KeywordTargetStatus;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
  isSynthetic?: boolean;
  /** First seen inside the requested period, with data from before it. */
  isNew?: boolean;
  /** Only Bing reports it: the weekly Bing history is its detail page. */
  bingOnly?: boolean;
};

export type ProjectPageListItem = {
  /** First seen inside the requested period, with data from before it. */
  isNew?: boolean;
  id: string;
  title?: string;
  url: string;
  statusCode?: number | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change?: number;
};

export type PageStatusDistribution = {
  "2xx": number;
  "3xx": number;
  "4xx": number;
  "5xx": number;
  unknown: number;
};

/**
 * `unattributed` mirrors the server's ProjectPagesSummary (spec 6.3 finding
 * 2): GSC rows that matched no page and were therefore left out of `pages`
 * entirely. Zero is the normal case.
 */
export type UnattributedPageRows = {
  rows: number;
  clicks: number;
  impressions: number;
};

export type PagesSummary = {
  top10Pages: number;
  totalDiscoveredPages: number;
  httpStatusDistribution: PageStatusDistribution;
  unattributed: UnattributedPageRows;
};

/** The project list, shared by the sidebar and every page. */
export const PROJECTS_DATA_KEY = "project-data:projects";

const emptyUnattributedPageRows = (): UnattributedPageRows => ({
  rows: 0,
  clicks: 0,
  impressions: 0,
});

export type CwvStatus = "good" | "needs-improvement" | "poor";

export type SitemapStatus = "ok" | "warn" | "error";

export type SitemapRow = {
  cuid: string;
  url: string;
  isIndex?: boolean;
  sources?: SitemapSource[];
  /** `ignored` stays in the list but is not read. */
  state?: SitemapListState;
  /** What Search Console lists of this sitemap, once it has been asked. */
  searchConsole?: SitemapSearchConsole;
  submitted: string;
  lastRead?: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
};

type ProjectDataFilters = Partial<
  Record<
    | "searchType"
    | "country"
    | "device"
    | "startDate"
    | "endDate"
    | "compare"
    | "httpStatus",
    string
  >
>;

export type ProjectOverviewData = {
  totalClicks: number;
  queryClicks: number;
  anonymizedQueryClicks: number;
  /** Spec 6.3 finding 2 — clicks on GSC rows that matched no page, so they are counted in totalClicks but appear in no row of `topPages`. */
  unattributedPageClicks: number;
  totalImpressions: number;
  avgCtr: number;
  avgPosition: number;
  clicksDeltaPercent: number | null;
  impressionsDeltaPercent: number | null;
  ctrDeltaPoints: number | null;
  positionDelta: number | null;
  keywordsTotal: number;
  keywordsDelta: number;
  pagesTotal: number;
  pagesDelta: number;
  keywordsTop1Total: number;
  keywordsTop1Delta: number;
  keywordsTop3Total: number;
  keywordsTop3Delta: number;
  keywordsTop10Total: number;
  keywordsTop10Delta: number;
  pagesTop10Total: number;
  pagesTop10Delta: number;
  newKeywordsTotal: number;
  newKeywordsDelta: number;
  newPagesTotal: number;
  newPagesDelta: number;
  topQueries: Array<{
    id: string;
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
    change: number | null;
    isSynthetic?: boolean;
  }>;
  topPages: Array<{
    id: string;
    url: string;
    title?: string | null;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    change: number;
  }>;
  trend: Array<{
    date: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    keywordsTop1: number;
    keywordsTop3: number;
    keywordsTop10: number;
    pagesTop10: number;
    newKeywords: number;
    newPages: number;
  }>;
};

const germanSignedDeltaFormatter = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const formatSignedDelta = (value: number | null | undefined) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";

  return `${value >= 0 ? "+" : ""}${germanSignedDeltaFormatter.format(value)}`;
};

const formatSignedPercentDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);

  return formatted === "—" ? formatted : `${formatted} %`;
};

const formatSignedPointDelta = (value: number | null | undefined) => {
  const formatted = formatSignedDelta(value);

  return formatted === "—" ? formatted : `${formatted} pp`;
};

/**
 * Without an answered overview there is no comparison. The views print these
 * strings as the change of a number, so anything else would be invented data.
 */
const NO_COMPARISON = {
  clicksDelta: "—",
  impressionsDelta: "—",
  ctrDelta: "—",
  positionDelta: "—",
};

const projectDataQuery = (filters?: ProjectDataFilters) => {
  if (!filters) return "";
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  const serialized = query.toString();
  return serialized ? `?${serialized}` : "";
};

const emptyPagesSummary = (): PagesSummary => ({
  top10Pages: 0,
  totalDiscoveredPages: 0,
  httpStatusDistribution: {
    "2xx": 0,
    "3xx": 0,
    "4xx": 0,
    "5xx": 0,
    unknown: 0,
  },
  unattributed: emptyUnattributedPageRows(),
});

export function normalizePagesSummary(
  summary: PagesSummary | undefined,
  pages: ProjectPageListItem[],
): PagesSummary {
  if (summary) return summary;

  return {
    top10Pages: pages.filter(
      (page) => typeof page.position === "number" && page.position <= 10,
    ).length,
    totalDiscoveredPages: pages.length,
    httpStatusDistribution: {
      "2xx": 0,
      "3xx": 0,
      "4xx": 0,
      "5xx": 0,
      unknown: pages.length,
    },
    // This branch reconstructs a summary from a response that did not carry
    // one, so it has no way to know what the server dropped. Zero is the only
    // honest value here, not a claim that nothing was dropped.
    unattributed: emptyUnattributedPageRows(),
  };
}

const hasPageCuid = <T extends { id?: string }>(
  page: T,
): page is T & { id: string } =>
  typeof page.id === "string" && page.id.length > 0;

/**
 * The one request for the project list, shared by everyone who reads it.
 * Awaitable like `useAsyncData`; without the await a component still waits for
 * it while rendering on the server.
 *
 * When `teamCuid` is provided, the list is filtered server-side via
 * `GET /api/projects?team=<cuid>` and refetches reactively on team switch.
 */
export function useProjectList(
  teamCuid?: MaybeRefOrGetter<string | null | undefined>,
) {
  const fetchOptions = import.meta.server
    ? { headers: useRequestHeaders(["cookie"]) }
    : undefined;

  if (teamCuid === undefined) {
    return useAsyncData(
      PROJECTS_DATA_KEY,
      () =>
        $fetch<{ projects: ProjectSummary[] }>("/api/projects", fetchOptions),
      {
        default: () => ({ projects: [] as ProjectSummary[] }),
        /* Every locked control reads this list. Readers that start together,
           on the server or in the browser, share the one request: the default
           would cancel the first and send a new one for each further reader. */
        dedupe: "defer" as const,
        /* While rendering on the server a loaded key would be asked again, once
           per reader, so there they read what the first one fetched. */
        ...(import.meta.server && {
          getCachedData: (key: string, nuxtApp: NuxtApp) =>
            nuxtApp.payload.data[key] as
              { projects: ProjectSummary[] } | undefined,
        }),
      },
    );
  }

  const resolvedTeam = computed(() => toValue(teamCuid) || null);
  const key = computed(() =>
    resolvedTeam.value
      ? `${PROJECTS_DATA_KEY}:team:${resolvedTeam.value}`
      : PROJECTS_DATA_KEY,
  );

  return useAsyncData(
    key,
    () => {
      const team = resolvedTeam.value;
      return $fetch<{ projects: ProjectSummary[] }>("/api/projects", {
        ...fetchOptions,
        ...(team ? { query: { team } } : {}),
      });
    },
    {
      default: () => ({ projects: [] as ProjectSummary[] }),
      dedupe: "defer" as const,
      ...(import.meta.server && {
        getCachedData: (cacheKey: string, nuxtApp: NuxtApp) =>
          nuxtApp.payload.data[cacheKey] as
            { projects: ProjectSummary[] } | undefined,
      }),
    },
  );
}

export type ProjectDataFeed = "overview" | "queries" | "pages" | "sitemaps";

export type UseProjectDataOptions = {
  feeds?: readonly ProjectDataFeed[];
};

const ALL_PROJECT_DATA_FEEDS: readonly ProjectDataFeed[] = [
  "overview",
  "queries",
  "pages",
  "sitemaps",
];

export async function useProjectData(
  projectId?: string,
  filters?: MaybeRefOrGetter<ProjectDataFilters>,
  options?: UseProjectDataOptions,
) {
  if (isVisualPrototypeMode(useRoute().query)) {
    const route = useRoute();
    const projects = computed<ProjectSummary[]>(() => prototypeProjects);
    const project = computed(
      () => projects.value.find((item) => item.id === projectId) ?? null,
    );
    const performanceSummary = computed(() => {
      if (route.path.endsWith("/queries") || route.path.endsWith("/pages")) {
        return {
          clicks: 18432,
          impressions: 284100,
          ctr: 6.48,
          position: 3.2,
          clicksDelta: "+125",
          impressionsDelta: "+8 %",
          ctrDelta: "-1,2 pp",
          positionDelta: "+4,4",
        };
      }

      const current = project.value;
      return {
        clicks: current?.clicks ?? 0,
        impressions: current?.impressions ?? 0,
        ctr: current?.avgCtr ?? 0,
        position: current?.avgPosition ?? 0,
        clicksDelta: "+8,4 %",
        impressionsDelta: "+12,1 %",
        ctrDelta: "+0,8 pp",
        positionDelta: "-1,2",
      };
    });
    const prototypePagesSummary = computed<PagesSummary>(() => ({
      top10Pages: prototypePages.filter((page) => page.position <= 10).length,
      totalDiscoveredPages: prototypePages.length,
      httpStatusDistribution: {
        "2xx": prototypePages.length,
        "3xx": 0,
        "4xx": 0,
        "5xx": 0,
        unknown: 0,
      },
      unattributed: emptyUnattributedPageRows(),
    }));

    return {
      project,
      projects,
      performanceSummary,
      queries: computed<QueryRow[]>(() =>
        prototypeQueries.map((query) => ({
          id: projectKeywordQueryId(projectId ?? "prototype", query.query),
          firstSeenDate: null,
          lastSeenDate: null,
          targetPage: null,
          targetStatus: "unset",
          ...query,
          change: query.change,
        })),
      ),
      pages: computed<ProjectPageListItem[]>(() =>
        prototypePages.map((page, index) => ({
          id: `prototype-page-${index + 1}`,
          statusCode: 200,
          ...page,
          change: page.change ?? 0,
        })),
      ),
      pagesSummary: prototypePagesSummary,
      sitemaps: computed<SitemapRow[]>(() =>
        prototypeSitemaps.map((sitemap) => ({
          ...sitemap,
          cuid: projectSitemapCuid(projectId ?? "prototype", sitemap.url),
        })),
      ),
      overview: computed(() => null as ProjectOverviewData | null),
      projectsStatus: computed((): SectionStatus => "success"),
      queriesStatus: computed((): SectionStatus => "success"),
      pagesStatus: computed((): SectionStatus => "success"),
      sitemapsStatus: computed((): SectionStatus => "success"),
    };
  }

  const fetchOptions = import.meta.server
    ? { headers: useRequestHeaders(["cookie"]) }
    : undefined;

  const projectsResult = await useProjectList();

  const projects = computed(() => projectsResult.data.value.projects);
  /* The feeds default to empty lists; only the status tells a failed or
     running request from an empty answer. */
  const projectsStatus = computed(
    (): SectionStatus => projectsResult.status.value,
  );

  if (!projectId) {
    const performanceSummary = computed(() => ({
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
      ...NO_COMPARISON,
    }));

    return {
      project: computed(() => null as ProjectSummary | null),
      projects,
      performanceSummary,
      queries: computed(() => [] as QueryRow[]),
      pages: computed(() => [] as ProjectPageListItem[]),
      pagesSummary: computed(emptyPagesSummary),
      sitemaps: computed(() => [] as SitemapRow[]),
      overview: computed(() => null as ProjectOverviewData | null),
      projectsStatus,
      /* Nothing is requested without a project. */
      queriesStatus: computed((): SectionStatus => "idle"),
      pagesStatus: computed((): SectionStatus => "idle"),
      sitemapsStatus: computed((): SectionStatus => "idle"),
    };
  }

  const requestedFeeds = new Set<ProjectDataFeed>(
    options?.feeds ?? ALL_PROJECT_DATA_FEEDS,
  );
  const filterQuery = computed(() => projectDataQuery(toValue(filters)));

  // Performance data depends on the selected date range / country, so the
  // useAsyncData cache key MUST include the filter. These keys are shared
  // across every page that calls useProjectData (overview, queries, pages,
  // keyword/page details). A filter-independent key let a fetch made for one
  // range serve stale data to another range, so the chart and KPI cards no
  // longer matched the date range shown in the menu and route query.
  const overviewKey = computed(
    () => `project-data:${projectId}:overview${filterQuery.value}`,
  );
  const queriesKey = computed(
    () => `project-data:${projectId}:queries${filterQuery.value}`,
  );
  const pagesKey = computed(
    () => `project-data:${projectId}:pages${filterQuery.value}`,
  );

  const [overviewResult, queriesResult, pagesResult, sitemapsResult] =
    await Promise.all([
      requestedFeeds.has("overview")
        ? useAsyncData(
            overviewKey,
            () =>
              $fetch<ProjectOverviewData>(
                `/api/projects/${projectId}/overview${filterQuery.value}`,
                fetchOptions,
              ),
            { default: () => null, watch: [filterQuery] },
          )
        : null,
      requestedFeeds.has("queries")
        ? useAsyncData(
            queriesKey,
            () =>
              $fetch<{ queries: QueryRow[] }>(
                `/api/projects/${projectId}/queries${filterQuery.value}`,
                fetchOptions,
              ),
            { default: () => ({ queries: [] }), watch: [filterQuery] },
          )
        : null,
      requestedFeeds.has("pages")
        ? useAsyncData(
            pagesKey,
            () =>
              $fetch<{ pages: ProjectPageListItem[]; summary: PagesSummary }>(
                `/api/projects/${projectId}/pages${filterQuery.value}`,
                fetchOptions,
              ),
            {
              default: () => ({ pages: [], summary: emptyPagesSummary() }),
              watch: [filterQuery],
            },
          )
        : null,
      requestedFeeds.has("sitemaps")
        ? useAsyncData(
            `project-data:${projectId}:sitemaps`,
            () =>
              $fetch<{ sitemaps: SitemapRow[] }>(
                `/api/projects/${projectId}/sitemaps`,
                fetchOptions,
              ),
            { default: () => ({ sitemaps: [] }) },
          )
        : null,
    ]);

  const project = computed(
    () => projects.value.find((item) => item.id === projectId) ?? null,
  );

  const performanceSummary = computed(() => {
    const overview = overviewResult?.data.value ?? null;
    if (overview) {
      return {
        clicks: overview.totalClicks,
        impressions: overview.totalImpressions,
        ctr: overview.avgCtr * 100,
        position: overview.avgPosition,
        clicksDelta: formatSignedPercentDelta(overview.clicksDeltaPercent),
        impressionsDelta: formatSignedPercentDelta(
          overview.impressionsDeltaPercent,
        ),
        ctrDelta: formatSignedPointDelta(overview.ctrDeltaPoints),
        positionDelta: formatSignedDelta(overview.positionDelta),
      };
    }

    const current = project.value;
    return {
      clicks: current?.clicks ?? 0,
      impressions: current?.impressions ?? 0,
      ctr: current?.avgCtr ?? 0,
      position: current?.avgPosition ?? 0,
      ...NO_COMPARISON,
    };
  });
  const loadedPages = computed<ProjectPageListItem[]>(() =>
    pagesResult ? pagesResult.data.value.pages.filter(hasPageCuid) : [],
  );

  return {
    project,
    projects,
    performanceSummary,
    queries: computed<QueryRow[]>(
      () => queriesResult?.data.value.queries ?? [],
    ),
    pages: loadedPages,
    pagesSummary: computed(() =>
      pagesResult
        ? normalizePagesSummary(
            pagesResult.data.value.summary,
            loadedPages.value,
          )
        : emptyPagesSummary(),
    ),
    sitemaps: computed<SitemapRow[]>(
      () => sitemapsResult?.data.value.sitemaps ?? [],
    ),
    overview: computed<ProjectOverviewData | null>(
      () => overviewResult?.data.value ?? null,
    ),
    projectsStatus,
    queriesStatus: computed(
      (): SectionStatus => queriesResult?.status.value ?? "idle",
    ),
    pagesStatus: computed(
      (): SectionStatus => pagesResult?.status.value ?? "idle",
    ),
    sitemapsStatus: computed(
      (): SectionStatus => sitemapsResult?.status.value ?? "idle",
    ),
  };
}
