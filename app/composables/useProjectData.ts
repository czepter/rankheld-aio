import { cwvData as prototypeCwvData } from "~/data/cwv";
import { pages as prototypePages } from "~/data/pages";
import { projects as prototypeProjects } from "~/data/projects";
import { queries as prototypeQueries } from "~/data/queries";
import { sitemaps as prototypeSitemaps } from "~/data/sitemaps";

export type ProjectSummary = {
  id: string;
  name: string;
  domain: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
  avgCtr: number;
  verifiedAt: string;
  propertyType?: string;
  status?: "verified" | "pending";
  actionLabel?: string;
};

export type QueryRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  change: number;
};

export type PageRow = {
  title?: string;
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type CwvStatus = "good" | "needs-improvement" | "poor";

export type CwvRow = {
  url: string;
  lcp: number;
  lcpStatus: CwvStatus;
  inp: number;
  inpStatus: CwvStatus;
  cls: number;
  clsStatus: CwvStatus;
};

export type SitemapStatus = "ok" | "warn" | "error";

export type SitemapRow = {
  url: string;
  submitted: string;
  lastRead?: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
};

type ProjectDataFilters = Partial<
  Record<"period" | "searchType" | "country" | "device", string>
>;

const projectDataQuery = (filters?: ProjectDataFilters) => {
  if (!filters) return "";
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  const serialized = query.toString();
  return serialized ? `?${serialized}` : "";
};

export async function useProjectData(
  projectId?: string,
  filters?: ProjectDataFilters,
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
          ctrDelta: "-1,2 %",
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
        ctrDelta: "+0,8 %",
        positionDelta: "-1,2",
      };
    });

    return {
      project,
      projects,
      performanceSummary,
      queries: computed<QueryRow[]>(() => prototypeQueries),
      pages: computed<PageRow[]>(() => prototypePages),
      cwvData: computed<CwvRow[]>(() => prototypeCwvData),
      sitemaps: computed<SitemapRow[]>(() => prototypeSitemaps),
    };
  }

  const fetchOptions = import.meta.server
    ? { headers: useRequestHeaders(["cookie"]) }
    : undefined;

  const { data: projectsData } = await useAsyncData(
    "project-data:projects",
    () => $fetch<{ projects: ProjectSummary[] }>("/api/projects", fetchOptions),
    {
      default: () => ({ projects: [] }),
    },
  );

  const projects = computed(() => projectsData.value.projects);

  if (!projectId) {
    const performanceSummary = computed(() => ({
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
      clicksDelta: "+8,4 %",
      impressionsDelta: "+12,1 %",
      ctrDelta: "+0,8 %",
      positionDelta: "-1,2",
    }));

    return {
      project: computed(() => null as ProjectSummary | null),
      projects,
      performanceSummary,
      queries: computed(() => [] as QueryRow[]),
      pages: computed(() => [] as PageRow[]),
      cwvData: computed(() => [] as CwvRow[]),
      sitemaps: computed(() => [] as SitemapRow[]),
    };
  }

  const filterQuery = projectDataQuery(filters);

  const [queriesResult, pagesResult, cwvResult, sitemapsResult] =
    await Promise.all([
      useAsyncData(
        `project-data:${projectId}:queries:${filterQuery}`,
        () =>
          $fetch<{ queries: QueryRow[] }>(
            `/api/projects/${projectId}/queries${filterQuery}`,
            fetchOptions,
          ),
        { default: () => ({ queries: [] }) },
      ),
      useAsyncData(
        `project-data:${projectId}:pages:${filterQuery}`,
        () =>
          $fetch<{ pages: PageRow[] }>(
            `/api/projects/${projectId}/pages${filterQuery}`,
            fetchOptions,
          ),
        { default: () => ({ pages: [] }) },
      ),
      useAsyncData(
        `project-data:${projectId}:cwv`,
        () =>
          $fetch<{ cwvData: CwvRow[] }>(
            `/api/projects/${projectId}/cwv`,
            fetchOptions,
          ),
        { default: () => ({ cwvData: [] }) },
      ),
      useAsyncData(
        `project-data:${projectId}:sitemaps`,
        () =>
          $fetch<{ sitemaps: SitemapRow[] }>(
            `/api/projects/${projectId}/sitemaps`,
            fetchOptions,
          ),
        { default: () => ({ sitemaps: [] }) },
      ),
    ]);

  const project = computed(
    () => projects.value.find((item) => item.id === projectId) ?? null,
  );

  const performanceSummary = computed(() => {
    const current = project.value;
    return {
      clicks: current?.clicks ?? 0,
      impressions: current?.impressions ?? 0,
      ctr: current?.avgCtr ?? 0,
      position: current?.avgPosition ?? 0,
      clicksDelta: "+8,4 %",
      impressionsDelta: "+12,1 %",
      ctrDelta: "+0,8 %",
      positionDelta: "-1,2",
    };
  });

  return {
    project,
    projects,
    performanceSummary,
    queries: computed(() => queriesResult.data.value.queries),
    pages: computed(() => pagesResult.data.value.pages),
    cwvData: computed(() => cwvResult.data.value.cwvData),
    sitemaps: computed(() => sitemapsResult.data.value.sitemaps),
  };
}
