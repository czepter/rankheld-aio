/**
 * The navigation is defined once here so the sidebar and the header's
 * breadcrumb cannot drift apart: the breadcrumb is derived from the same
 * groups the sidebar renders, never typed a second time.
 */
export type NavItem = {
  to: string;
  label: string;
  icon: string;
  exact?: boolean;
  excludePrefixes?: string[];
};

/**
 * `label` is the sidebar form (upper case), `title` the breadcrumb form. The
 * locale stores the title; the label is derived from it, so a translation
 * never has to be typed twice.
 */
export type NavGroup = { label: string; title: string; items: NavItem[] };

export const useAppNav = () => {
  const route = useRoute();
  const localePath = useLocalePath();
  const { isAdmin } = useAuth();
  const { t, locale } = useI18n();

  /* Called only from inside computed() so the result follows the locale. */
  const navGroup = (key: string, items: NavItem[]): NavGroup => {
    const title = t(key);
    return { label: title.toLocaleUpperCase(locale.value), title, items };
  };

  const projectId = computed(() => route.params.project as string | undefined);
  const inProject = computed(() => !!projectId.value);
  const projectBase = computed(() => `/project/${projectId.value}`);

  const projectNavGroups = computed<NavGroup[]>(() => [
    navGroup("nav.groups.dashboard", [
      {
        to: localePath(projectBase.value),
        label: t("nav.dashboard.performance"),
        icon: "lucide:chart-line",
        exact: true,
      },
    ]),
    navGroup("nav.groups.searchConsole", [
      {
        to: localePath(`${projectBase.value}/search-console`),
        label: t("nav.searchConsole.overview"),
        icon: "lucide:layout-dashboard",
        exact: true,
      },
      {
        to: localePath(`${projectBase.value}/search-console/queries`),
        label: t("nav.searchConsole.queries"),
        icon: "lucide:search",
      },
      {
        to: localePath(`${projectBase.value}/search-console/pages`),
        label: t("nav.searchConsole.pages"),
        icon: "lucide:file-text",
      },
      {
        to: localePath(`${projectBase.value}/search-console/groups`),
        label: t("nav.searchConsole.groups"),
        icon: "lucide:tags",
      },
      {
        to: localePath(`${projectBase.value}/search-console/opportunities`),
        label: t("nav.searchConsole.opportunities"),
        icon: "lucide:target",
      },
    ]),
    navGroup("nav.groups.serpTracking", [
      {
        to: localePath(`${projectBase.value}/serp-tracking`),
        label: t("nav.serpTracking.overview"),
        icon: "lucide:layout-dashboard",
        exact: true,
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/keywords`),
        label: t("nav.serpTracking.keywords"),
        icon: "lucide:key-round",
        excludePrefixes: [
          localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
        ],
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
        label: t("nav.serpTracking.groups"),
        icon: "lucide:folder-tree",
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/competitors`),
        label: t("nav.serpTracking.competitors"),
        icon: "lucide:swords",
      },
      {
        to: localePath(`${projectBase.value}/serp-tracking/settings`),
        label: t("nav.serpTracking.settings"),
        icon: "lucide:settings-2",
      },
    ]),
    navGroup("nav.groups.onpage", [
      {
        to: localePath(`${projectBase.value}/onpage`),
        label: t("nav.onpage.overview"),
        icon: "lucide:layout-dashboard",
        exact: true,
      },
      {
        to: localePath(`${projectBase.value}/onpage/pages`),
        label: t("nav.onpage.pages"),
        icon: "lucide:file-text",
        excludePrefixes: [
          localePath(`${projectBase.value}/onpage/pages/groups`),
        ],
      },
      {
        to: localePath(`${projectBase.value}/onpage/pages/groups`),
        label: t("nav.onpage.pageGroups"),
        icon: "lucide:folder-tree",
      },
      {
        to: localePath(`${projectBase.value}/onpage/sitemaps`),
        label: t("nav.onpage.sitemaps"),
        icon: "lucide:map",
      },
    ]),
    navGroup("nav.groups.annotations", [
      {
        to: localePath(`${projectBase.value}/annotations`),
        label: t("nav.groups.annotations"),
        icon: "lucide:message-square-text",
      },
    ]),
  ]);

  const globalNav = computed(() => [
    {
      to: localePath("/dashboard"),
      label: t("nav.groups.properties"),
      icon: "lucide:panel-left",
      exact: true,
    },
  ]);

  /** The group the global nav sits in; the sidebar prints its upper-case label. */
  const globalGroup = computed(() =>
    navGroup("nav.groups.properties", globalNav.value),
  );
  const globalGroupLabel = computed(() => globalGroup.value.label);

  const bottomNav = computed(() => {
    const items: NavItem[] = [];
    if (inProject.value) {
      items.push({
        to: localePath(`${projectBase.value}/settings`),
        label: t("nav.bottom.projectSettings"),
        icon: "lucide:sliders-horizontal",
        exact: true,
      });
    }
    items.push({
      to: localePath("/account"),
      label: t("nav.bottom.account"),
      icon: "lucide:settings",
    });
    if (isAdmin.value) {
      items.push({
        to: localePath("/admin"),
        label: t("nav.bottom.admin"),
        icon: "lucide:shield",
      });
    }
    return items;
  });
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

  /** The group holding the active item, plus that item. */
  const breadcrumb = computed(() => {
    const groups: NavGroup[] = inProject.value
      ? projectNavGroups.value
      : [globalGroup.value];

    for (const group of [
      ...groups,
      navGroup("nav.groups.settings", bottomNav.value),
    ]) {
      const item = group.items.find((entry) =>
        isActive(entry.to, entry.exact, entry.excludePrefixes),
      );

      if (item) {
        const parent = group.title;

        /* A one-item group repeats itself in the trail; show the leaf alone. */
        return parent === item.label
          ? { parent: null, leaf: item.label }
          : { parent, leaf: item.label };
      }
    }

    return { parent: null, leaf: "" };
  });

  return {
    projectId,
    inProject,
    projectBase,
    projectNavGroups,
    globalNav,
    globalGroupLabel,
    bottomNav,
    isActive,
    breadcrumb,
  };
};
