<script setup lang="ts">
import { formatProjectLastUpdatedText } from "~/utils/project-last-updated";

const route = useRoute();
const localePath = useLocalePath();
const { isAdmin } = useAuth();
const { projects } = await useProjectData();

type NavItem = {
  to: string;
  label: string;
  icon: string;
  exact?: boolean;
  excludePrefixes?: string[];
};

const projectId = computed(() => route.params.project as string | undefined);

const inProject = computed(() => !!projectId.value);

const projectBase = computed(() => `/project/${projectId.value}`);
const currentProject = computed(() =>
  projectId.value
    ? (projects.value.find((project) => project.id === projectId.value) ?? null)
    : null,
);
const lastUpdatedNow = ref(new Date());
let lastUpdatedTimer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  lastUpdatedTimer = setInterval(() => {
    lastUpdatedNow.value = new Date();
  }, 60_000);
});

onBeforeUnmount(() => {
  if (lastUpdatedTimer) clearInterval(lastUpdatedTimer);
});

const lastUpdatedText = computed(() =>
  formatProjectLastUpdatedText(
    currentProject.value?.lastSyncAt,
    lastUpdatedNow.value,
  ),
);

const projectNavGroups = computed<{ label: string; items: NavItem[] }[]>(() => [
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
        to: localePath(`${projectBase.value}/serp-tracking/rankings`),
        label: "Rankings",
        icon: "lucide:trending-up",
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
        to: localePath(`${projectBase.value}/serp-tracking/keywords/groups`),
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
      {
        to: localePath(`${projectBase.value}/onpage/cwv`),
        label: "Core Web Vitals",
        icon: "lucide:gauge",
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
]);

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

const isActive = (to: string, exact?: boolean, excludePrefixes?: string[]) => {
  if (excludePrefixes?.some((prefix) => route.path.startsWith(prefix))) {
    return false;
  }

  return exact ? route.path === to : route.path.startsWith(to);
};
</script>

<template>
  <aside
    class="border-r border-border bg-background flex flex-col py-3 overflow-y-auto"
    style="
      position: sticky;
      top: 56px;
      height: calc(100vh - 56px);
      width: 240px;
    "
  >
    <!-- Project nav or global nav -->
    <nav class="flex-1 flex flex-col">
      <template v-if="inProject">
        <div v-for="group in projectNavGroups" :key="group.label" class="pb-2">
          <p
            class="px-4 pt-2 pb-1 text-[10px] font-bold tracking-widest uppercase text-muted-foreground opacity-60"
          >
            {{ group.label }}
          </p>
          <NuxtLink
            v-for="item in group.items"
            :key="item.to"
            :to="item.to"
            :class="[
              'flex items-center gap-2.5 px-4 py-2 text-[13px] font-medium transition-colors border-l-2',
              isActive(item.to, item.exact, item.excludePrefixes)
                ? 'border-primary text-primary bg-[rgb(250_255_105/0.08)]'
                : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
            ]"
          >
            <Icon
              :name="item.icon"
              class="size-4 shrink-0"
              :class="
                isActive(item.to, item.exact, item.excludePrefixes)
                  ? 'opacity-100 text-primary'
                  : 'opacity-60'
              "
            />
            {{ item.label }}
          </NuxtLink>
        </div>
      </template>
      <template v-else>
        <NuxtLink
          v-for="item in globalNav"
          :key="item.to"
          :to="item.to"
          :class="[
            'flex items-center gap-2.5 px-4 py-2 text-[13px] font-medium transition-colors border-l-2',
            isActive(item.to, item.exact)
              ? 'border-primary text-primary bg-[rgb(250_255_105/0.08)]'
              : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
          ]"
        >
          <Icon
            :name="item.icon"
            class="size-4 shrink-0"
            :class="
              isActive(item.to, item.exact)
                ? 'opacity-100 text-primary'
                : 'opacity-60'
            "
          />
          {{ item.label }}
        </NuxtLink>
      </template>
    </nav>

    <p
      v-if="inProject && lastUpdatedText"
      class="px-4 pb-3 text-center text-xs text-muted-foreground"
    >
      {{ lastUpdatedText }}
    </p>

    <!-- Divider + bottom nav -->
    <div class="border-t border-border pt-2 mt-2">
      <NuxtLink
        v-for="item in bottomNav"
        :key="item.to"
        :to="item.to"
        :class="[
          'flex items-center gap-2.5 px-4 py-2 text-[13px] font-medium transition-colors border-l-2',
          isActive(item.to)
            ? 'border-primary text-primary bg-[rgb(250_255_105/0.08)]'
            : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
        ]"
      >
        <Icon :name="item.icon" class="size-4 shrink-0 opacity-60" />
        {{ item.label }}
      </NuxtLink>
    </div>
  </aside>
</template>
