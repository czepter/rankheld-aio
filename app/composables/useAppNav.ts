/**
 * The sidebar is one level: plain links and foldable groups, in the order they
 * are listed here. It is defined once, apart from the component that draws it.
 */
export type NavItem = {
  to: string;
  label: string;
  /** Names the count the sidebar shows next to the label, once it has it. */
  badge?: "onpageEvents" | "recommendations";
  exact?: boolean;
  excludePrefixes?: string[];
};

export type NavGroup = {
  key: string;
  title: string;
  /** Every route at or below this path belongs to the group. */
  base: string;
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

  const projectNav = computed<NavEntry[]>(() => [
    {
      kind: "link",
      to: localePath(projectBase.value),
      label: t("nav.dashboard.performance"),
      exact: true,
    },
    {
      kind: "link",
      to: localePath(`${projectBase.value}/recommendations`),
      label: t("nav.dashboard.recommendations"),
      badge: "recommendations",
    },
    {
      kind: "group",
      key: "searchConsole",
      title: t("nav.groups.searchConsole"),
      base: localePath(`${projectBase.value}/search-console`),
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
        {
          to: localePath(`${projectBase.value}/serp-tracking/settings`),
          label: t("nav.serpTracking.settings"),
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
    {
      kind: "link",
      to: localePath(`${projectBase.value}/annotations`),
      label: t("nav.groups.annotations"),
    },
    {
      /* Not exact: the sync sub-page belongs to the project settings. */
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
    const group = projectNav.value.find(
      (entry) =>
        entry.kind === "group" &&
        (route.path === entry.base || route.path.startsWith(`${entry.base}/`)),
    );
    return group?.kind === "group" ? group.key : null;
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
