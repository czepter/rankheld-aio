<script setup lang="ts">
import { formatProjectLastUpdatedText } from "~/utils/project-last-updated";

const localePath = useLocalePath();
const { t } = useI18n();
const { projects } = await useProjectData();
const {
  projectId,
  inProject,
  projectNavGroups,
  globalNav,
  globalGroupLabel,
  bottomNav,
  isActive,
} = useAppNav();

const currentProject = computed(() =>
  projectId.value
    ? (projects.value.find((project) => project.id === projectId.value) ?? null)
    : null,
);

const otherProjects = computed(() =>
  projects.value.filter((project) => project.id !== projectId.value),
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

const itemClass = (active: boolean) => [
  "flex h-8 items-center gap-2 rounded-sm px-2 text-[13px] transition-colors",
  active
    ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
    : "text-sidebar-foreground hover:bg-sidebar-accent/40",
];
</script>

<template>
  <aside
    class="flex h-full flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
  >
    <!-- Brand -->
    <NuxtLink
      :to="localePath('/dashboard')"
      class="flex h-14 shrink-0 items-center gap-2 px-3 no-underline"
    >
      <span
        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
      >
        <Icon name="lucide:bar-chart-2" class="size-4" />
      </span>
      <span class="min-w-0">
        <span class="block truncate text-sm font-semibold">rankheld</span>
        <span class="block truncate text-[11px] text-muted-foreground">
          SEO Dashboard
        </span>
      </span>
    </NuxtLink>

    <!-- Project switcher. Leaving a project belongs here, not in the footer. -->
    <div v-if="inProject" class="shrink-0 px-2 pb-2">
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <button
            type="button"
            class="flex h-9 w-full items-center gap-2 rounded-sm border border-sidebar-border bg-card px-2 text-left shadow-xs transition-colors hover:border-input"
          >
            <span
              class="flex size-[22px] shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground"
            >
              <Icon name="lucide:globe" class="size-3.5" />
            </span>
            <span class="min-w-0 flex-1 truncate text-[13px] font-medium">
              {{ currentProject?.domain ?? t("nav.sidebar.selectProperty") }}
            </span>
            <Icon
              name="lucide:chevrons-up-down"
              class="size-3.5 shrink-0 text-muted-foreground"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" class="w-[15rem]">
          <DropdownMenuLabel
            class="text-[11px] font-normal text-muted-foreground"
          >
            {{ t("nav.groups.properties") }}
          </DropdownMenuLabel>
          <DropdownMenuItem v-if="currentProject" disabled class="opacity-100">
            <Icon name="lucide:globe" class="size-3.5" />
            <span class="truncate">{{ currentProject.domain }}</span>
            <Icon
              name="lucide:check"
              class="ml-auto size-3.5 text-accent-ink"
            />
          </DropdownMenuItem>
          <DropdownMenuItem
            v-for="project in otherProjects"
            :key="project.id"
            as-child
          >
            <NuxtLink :to="localePath(`/project/${project.id}`)">
              <Icon name="lucide:globe" class="size-3.5" />
              <span class="truncate">{{ project.domain }}</span>
            </NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem as-child>
            <NuxtLink :to="localePath('/dashboard')">
              <Icon name="lucide:panel-left" class="size-3.5" />
              {{ t("nav.sidebar.allProperties") }}
            </NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuItem as-child>
            <NuxtLink :to="localePath('/dashboard?add=1')">
              <Icon name="lucide:plus" class="size-3.5" />
              {{ t("nav.sidebar.addProperty") }}
            </NuxtLink>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <!-- Project nav or global nav -->
    <nav class="flex-1 px-2 pb-2">
      <template v-if="inProject">
        <div v-for="group in projectNavGroups" :key="group.label" class="pb-1">
          <p class="px-2 pt-2.5 pb-1 text-[11px] text-muted-foreground">
            {{ group.label }}
          </p>
          <NuxtLink
            v-for="item in group.items"
            :key="item.to"
            :to="item.to"
            :class="
              itemClass(isActive(item.to, item.exact, item.excludePrefixes))
            "
          >
            <Icon
              :name="item.icon"
              class="size-4 shrink-0"
              :class="
                isActive(item.to, item.exact, item.excludePrefixes)
                  ? 'opacity-100'
                  : 'opacity-70'
              "
            />
            <span>{{ item.label }}</span>
          </NuxtLink>
        </div>
      </template>
      <template v-else>
        <p class="px-2 pt-2.5 pb-1 text-[11px] text-muted-foreground">
          {{ globalGroupLabel }}
        </p>
        <NuxtLink
          v-for="item in globalNav"
          :key="item.to"
          :to="item.to"
          :class="itemClass(isActive(item.to, item.exact))"
        >
          <Icon
            :name="item.icon"
            class="size-4 shrink-0"
            :class="
              isActive(item.to, item.exact) ? 'opacity-100' : 'opacity-70'
            "
          />
          <span>{{ item.label }}</span>
        </NuxtLink>
      </template>
    </nav>

    <div class="mt-auto shrink-0 border-t border-sidebar-border p-2">
      <NuxtLink
        v-for="item in bottomNav"
        :key="item.to"
        :to="item.to"
        :class="itemClass(isActive(item.to, item.exact))"
      >
        <Icon :name="item.icon" class="size-4 shrink-0 opacity-70" />
        <span>{{ item.label }}</span>
      </NuxtLink>
      <p
        v-if="inProject && lastUpdatedText"
        class="px-2 pt-2 text-[11px] text-muted-foreground"
      >
        {{ lastUpdatedText }}
      </p>
    </div>
  </aside>
</template>
