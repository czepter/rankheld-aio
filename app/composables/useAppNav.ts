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

export type NavGroup = { label: string; items: NavItem[] };

/** Group labels are stored upper case; these keep their own casing. */
const CASED: Record<string, string> = {
  onpage: "OnPage",
  serp: "SERP",
  gsc: "GSC",
  cwv: "CWV",
};

const titleCase = (label: string) =>
  label
    .toLowerCase()
    .split(" ")
    .map((word) => CASED[word] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

export const useAppNav = () => {
  const route = useRoute();
  const localePath = useLocalePath();
  const { isAdmin } = useAuth();

  const projectId = computed(() => route.params.project as string | undefined);
  const inProject = computed(() => !!projectId.value);
  const projectBase = computed(() => `/project/${projectId.value}`);

  const projectNavGroups = computed<{ label: string; items: NavItem[] }[]>(
    () => [
      {
        label: "DASHBOARD",
        items: [
          {
            to: localePath(projectBase.value),
            label: "Performance",
            icon: "lucide:chart-line",
            exact: true,
          },
        ],
      },
      {
        label: "SEARCH CONSOLE",
        items: [
          {
            to: localePath(`${projectBase.value}/search-console`),
            label: "Übersicht",
            icon: "lucide:layout-dashboard",
            exact: true,
          },
          {
            to: localePath(`${projectBase.value}/search-console/queries`),
            label: "Suchanfragen",
            icon: "lucide:search",
          },
          {
            to: localePath(`${projectBase.value}/search-console/pages`),
            label: "Seiten",
            icon: "lucide:file-text",
          },
          {
            to: localePath(`${projectBase.value}/search-console/groups`),
            label: "Keyword-Gruppen",
            icon: "lucide:tags",
          },
        ],
      },
      {
        label: "SERP TRACKING",
        items: [
          {
            to: localePath(`${projectBase.value}/serp-tracking`),
            label: "Übersicht",
            icon: "lucide:layout-dashboard",
            exact: true,
          },
          {
            to: localePath(`${projectBase.value}/serp-tracking/keywords`),
            label: "Keywords",
            icon: "lucide:key-round",
            excludePrefixes: [
              localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
            ],
          },
          {
            to: localePath(
              `${projectBase.value}/serp-tracking/keywords/groups`,
            ),
            label: "Gruppen",
            icon: "lucide:folder-tree",
          },
          {
            to: localePath(`${projectBase.value}/serp-tracking/competitors`),
            label: "Competitors",
            icon: "lucide:swords",
          },
          {
            to: localePath(`${projectBase.value}/serp-tracking/settings`),
            label: "Einstellungen",
            icon: "lucide:settings-2",
          },
        ],
      },
      {
        label: "ONPAGE",
        items: [
          {
            to: localePath(`${projectBase.value}/onpage`),
            label: "Übersicht",
            icon: "lucide:layout-dashboard",
            exact: true,
          },
          {
            to: localePath(`${projectBase.value}/onpage/pages`),
            label: "Seiten",
            icon: "lucide:file-text",
            excludePrefixes: [
              localePath(`${projectBase.value}/onpage/pages/groups`),
            ],
          },
          {
            to: localePath(`${projectBase.value}/onpage/pages/groups`),
            label: "Seitengruppen",
            icon: "lucide:folder-tree",
          },
          {
            to: localePath(`${projectBase.value}/onpage/sitemaps`),
            label: "Sitemaps",
            icon: "lucide:map",
          },
        ],
      },
      {
        label: "ANNOTATIONEN",
        items: [
          {
            to: localePath(`${projectBase.value}/annotations`),
            label: "Annotationen",
            icon: "lucide:message-square-text",
          },
        ],
      },
    ],
  );

  const globalNav = computed(() => [
    {
      to: localePath("/dashboard"),
      label: "Properties",
      icon: "lucide:panel-left",
      exact: true,
    },
  ]);

  const bottomNav = computed(() => {
    const items: NavItem[] = [];
    if (inProject.value) {
      items.push({
        to: localePath(`${projectBase.value}/settings`),
        label: "Projekt-Einstellungen",
        icon: "lucide:sliders-horizontal",
        exact: true,
      });
    }
    items.push({
      to: localePath("/account"),
      label: "Settings",
      icon: "lucide:settings",
    });
    if (isAdmin.value) {
      items.push({
        to: localePath("/admin"),
        label: "Admin",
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
      : [{ label: "PROPERTIES", items: globalNav.value }];

    for (const group of [
      ...groups,
      { label: "EINSTELLUNGEN", items: bottomNav.value },
    ]) {
      const item = group.items.find((entry) =>
        isActive(entry.to, entry.exact, entry.excludePrefixes),
      );

      if (item) {
        const parent = titleCase(group.label);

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
    bottomNav,
    isActive,
    breadcrumb,
  };
};
