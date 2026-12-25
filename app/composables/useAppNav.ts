/**
 * The sidebar is one level: plain links and foldable groups, in the order they
 * are listed here. It is defined once, apart from the component that draws it.
 */
export type NavItem = {
  to: string;
  label: string;
  /** Names the count the sidebar shows next to the label, once it has it. */
  badge?: "onpageEvents" | "recommendations" | "measures";
  exact?: boolean;
  excludePrefixes?: string[];
  /** A sub-heading the sidebar draws above this item. */
  heading?: string;
};

export type NavGroup = {
  key: string;
  title: string;
  /** Every route at or below this path belongs to the group. */
  base: string;
  /** Routes under the base that belong to another entry in the nav. */
  excludePrefixes?: string[];
  /** Routes outside the base that still belong to this group. */
  includePrefixes?: string[];
  items: NavItem[];
};

export type NavEntry =
  ({ kind: "link" } & NavItem) | ({ kind: "group" } & NavGroup);

/**
 * A group is open when it holds the current route, unless the reader folded it
 * by hand. The manual choices are dropped on every navigation.
 */
export const isNavGroupOpen = (
  manual: Record<string, boolean>,
  key: string,
  currentKey: string | null,
) => manual[key] ?? key === currentKey;

export const useAppNav = () => {
  const route = useRoute();
  const localePath = useLocalePath();
  const { isAdmin } = useAuth();
  const { t } = useI18n();

  const projectId = computed(() => route.params.project as string | undefined);
  const inProject = computed(() => !!projectId.value);
  const projectBase = computed(() => `/project/${projectId.value}`);
  /* The Bing pages exist for a project with a Bing site; without one the
     group is what it always was. */
  const { connected: bingConnected } = useBingStatus(projectId);
  const { visible: analyticsVisible } = useAnalyticsAccess(projectId);
  /* Only where the project list allows it; otherwise the page answers 404. */
  const { available: aiVisibilityAvailable } =
    useAiVisibilityAvailable(projectId);

  const projectNav = computed<NavEntry[]>(() => [
    {
      kind: "link",
      to: localePath(projectBase.value),
      label: t("nav.dashboard.performance"),
      exact: true,
    },
    {
      kind: "group",
      key: "recommendations",
      title: t("nav.dashboard.recommendations"),
      base: localePath(`${projectBase.value}/recommendations`),
      includePrefixes: [
        localePath(`${projectBase.value}/measures`),
        localePath(`${projectBase.value}/search-console/opportunities`),
      ],
      items: [
        {
          to: localePath(`${projectBase.value}/recommendations`),
          label: t("nav.recommendations.overview"),
          exact: true,
          badge: "recommendations",
        },
        {
          to: localePath(`${projectBase.value}/measures`),
          label: t("nav.recommendations.mine"),
          badge: "measures",
        },
        {
          to: localePath(`${projectBase.value}/search-console/opportunities`),
          label: t("nav.dashboard.strikingDistance"),
        },
      ],
    },
    {
      kind: "group",
      key: "searchConsole",
      title: t("nav.groups.searchConsole"),
      base: localePath(`${projectBase.value}/search-console`),
      excludePrefixes: [
        localePath(`${projectBase.value}/search-console/opportunities`),
      ],
      items: [
        {
          to: localePath(`${projectBase.value}/search-console`),
          label: t("nav.searchConsole.overview"),
          exact: true,
        },
        {
          to: localePath(`${projectBase.value}/search-console/queries`),
          label: t("nav.searchConsole.queries"),
        },
        {
          to: localePath(`${projectBase.value}/search-console/pages`),
          label: t("nav.searchConsole.pages"),
        },
        {
          to: localePath(`${projectBase.value}/search-console/groups`),
          label: t("nav.searchConsole.groups"),
        },
        ...(bingConnected.value
          ? [
              {
                to: localePath(`${projectBase.value}/search-console/crawl`),
                label: t("nav.searchConsole.crawl"),
                heading: t("nav.searchConsole.bing"),
              },
              {
                to: localePath(`${projectBase.value}/search-console/submit`),
                label: t("nav.searchConsole.submit"),
              },
              {
                to: localePath(`${projectBase.value}/search-console/backlinks`),
                label: t("nav.searchConsole.backlinks"),
              },
            ]
          : []),
      ],
    },
    {
      kind: "group",
      key: "serpTracking",
      title: t("nav.groups.serpTracking"),
      base: localePath(`${projectBase.value}/serp-tracking`),
      items: [
        {
          to: localePath(`${projectBase.value}/serp-tracking`),
          label: t("nav.serpTracking.overview"),
          exact: true,
        },
        {
          to: localePath(`${projectBase.value}/serp-tracking/keywords`),
          label: t("nav.serpTracking.keywords"),
          excludePrefixes: [
            localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
          ],
        },
        {
          to: localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
          label: t("nav.serpTracking.groups"),
        },
        {
          to: localePath(`${projectBase.value}/serp-tracking/competitors`),
          label: t("nav.serpTracking.competitors"),
        },
      ],
    },
    ...(aiVisibilityAvailable.value
      ? [
          {
            kind: "link" as const,
            to: localePath(`${projectBase.value}/ai-visibility`),
            label: t("nav.groups.aiVisibility"),
          },
        ]
      : []),
    {
      kind: "group",
      key: "research",
      title: t("nav.groups.research"),
      base: localePath(`${projectBase.value}/research`),
      items: [
        {
          to: localePath(`${projectBase.value}/research/keywords`),
          label: t("nav.research.keywords"),
        },
        {
          to: localePath(`${projectBase.value}/research/saved-keywords`),
          label: t("nav.research.savedKeywords"),
        },
        {
          to: localePath(`${projectBase.value}/research/serp-preview`),
          label: t("nav.research.serpPreview"),
        },
        {
          to: localePath(`${projectBase.value}/research/questions`),
          label: t("nav.research.questions"),
        },
        {
          to: localePath(`${projectBase.value}/research/domain`),
          label: t("nav.research.domain"),
        },
        {
          to: localePath(`${projectBase.value}/research/competitors`),
          label: t("nav.research.competitors"),
        },
        {
          to: localePath(`${projectBase.value}/research/keyword-gap`),
          label: t("nav.research.keywordGap"),
        },
        {
          to: localePath(`${projectBase.value}/research/backlinks`),
          label: t("nav.research.backlinks"),
        },
      ],
    },
    {
      kind: "group",
      key: "onpage",
      title: t("nav.groups.onpage"),
      base: localePath(`${projectBase.value}/onpage`),
      items: [
        {
          to: localePath(`${projectBase.value}/onpage`),
          label: t("nav.onpage.overview"),
          exact: true,
        },
        {
          to: localePath(`${projectBase.value}/onpage/events`),
          label: t("nav.onpage.events"),
          badge: "onpageEvents",
        },
        {
          to: localePath(`${projectBase.value}/onpage/pages`),
          label: t("nav.onpage.pages"),
          excludePrefixes: [
            localePath(`${projectBase.value}/onpage/pages/groups`),
          ],
        },
        {
          to: localePath(`${projectBase.value}/onpage/pages/groups`),
          label: t("nav.onpage.pageGroups"),
        },
        {
          to: localePath(`${projectBase.value}/onpage/sitemaps`),
          label: t("nav.onpage.sitemaps"),
        },
        {
          to: localePath(`${projectBase.value}/onpage/audit`),
          label: t("nav.onpage.audit"),
        },
      ],
    },
    ...(analyticsVisible.value
      ? [
          {
            kind: "link" as const,
            to: localePath(`${projectBase.value}/analytics`),
            label: t("nav.dashboard.analytics"),
          },
        ]
      : []),
    {
      kind: "link",
      to: localePath(`${projectBase.value}/annotations`),
      label: t("nav.groups.annotations"),
    },
    {
      kind: "link",
      to: localePath(`${projectBase.value}/milestones`),
      label: t("nav.groups.milestones"),
    },
    {
      /* Not exact: every /settings/* sub-page belongs to the project settings. */
      kind: "link",
      to: localePath(`${projectBase.value}/settings`),
      label: t("nav.bottom.projectSettings"),
    },
  ]);

  /** What the sidebar shows outside a project. */
  const globalNav = computed<NavItem[]>(() => [
    {
      to: localePath("/dashboard"),
      label: t("nav.groups.properties"),
      exact: true,
    },
  ]);

  const adminNav = computed<NavItem | null>(() =>
    isAdmin.value
      ? { to: localePath("/admin"), label: t("nav.bottom.admin") }
      : null,
  );

  const isActive = (
    to: string,
    exact?: boolean,
    excludePrefixes?: string[],
  ) => {
    if (excludePrefixes?.some((prefix) => route.path.startsWith(prefix))) {
      return false;
    }

    return exact ? route.path === to : route.path.startsWith(to);
  };

  /** The group holding the current route, detail pages included. */
  const currentGroupKey = computed<string | null>(() => {
    if (!inProject.value) return null;
    const path = route.path;
    const under = (prefix: string) =>
      path === prefix || path.startsWith(`${prefix}/`);
    const groups = projectNav.value.filter(
      (entry): entry is { kind: "group" } & NavGroup => entry.kind === "group",
    );
    /* An explicit include wins over any other group's base, whatever the order. */
    const included = groups.find((group) => group.includePrefixes?.some(under));
    if (included) return included.key;
    const group = groups.find(
      (entry) => !entry.excludePrefixes?.some(under) && under(entry.base),
    );
    return group?.key ?? null;
  });

  return {
    projectId,
    inProject,
    projectBase,
    projectNav,
    globalNav,
    adminNav,
    isActive,
    currentGroupKey,
  };
};
