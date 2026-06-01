export type ProjectSummary = {
  id: string;
  name: string;
  domain: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
  avgCtr: number;
  verifiedAt: string;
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
  discovered: number;
  indexed: number;
  status: SitemapStatus;
};

export async function useProjectData(projectId?: string) {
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

  const [queriesResult, pagesResult, cwvResult, sitemapsResult] =
    await Promise.all([
      useAsyncData(
        `project-data:${projectId}:queries`,
        () =>
          $fetch<{ queries: QueryRow[] }>(
            `/api/projects/${projectId}/queries`,
            fetchOptions,
          ),
        { default: () => ({ queries: [] }) },
      ),
      useAsyncData(
        `project-data:${projectId}:pages`,
        () =>
          $fetch<{ pages: PageRow[] }>(
            `/api/projects/${projectId}/pages`,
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
