<script setup lang="ts">
import { isNavGroupOpen, type NavItem } from "~/composables/useAppNav";
import {
  PROJECTS_DATA_KEY,
  useProjectList,
  type ProjectSummary,
} from "~/composables/useProjectData";
import { useTeams } from "~/composables/useTeams";
import { propertyGroups, type PropertyGroup } from "~/utils/property-groups";
import { displayDomain } from "~/utils/prototype-format";
import { teamPath } from "~/utils/teams";

/* A link was chosen. The drawer closes on it. */
const emit = defineEmits<{ navigate: [] }>();

/* The shell and the drawer can both hold a sidebar, so ids are per instance. */
const uid = useId();
const groupId = (key: string) => `${uid}-nav-group-${key}`;

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const teamList = useTeams();
await teamList.ready;
const { teams, selected: team } = teamList;
const teamCuid = computed(() => team.value?.cuid ?? null);
/* The team chosen in the switcher above narrows the list server-side. The
   property the page is about stays named even when it is not in it. */
const scopedList = await useProjectList(teamCuid);
const listed = computed(() => scopedList.data.value.projects);
const unscopedProjects = useNuxtData<{ projects: ProjectSummary[] }>(
  PROJECTS_DATA_KEY,
);
const {
  projectId,
  inProject,
  projectNav,
  globalNav,
  adminNav,
  isActive,
  currentGroupKey,
} = useAppNav();

const eventCount = useOnpageEventCount(projectId);
const recommendationCount = useRecommendationCount(projectId);
const measureCount = useMeasureCount(projectId);
/* Nothing to do shows no number rather than a zero. */
const badgeText = (badge: NavItem["badge"]) => {
  const count =
    badge === "onpageEvents"
      ? eventCount.value
      : badge === "recommendations"
        ? recommendationCount.value
        : badge === "measures"
          ? measureCount.value
          : null;
  if (count === null) return null;
  if ((badge === "recommendations" || badge === "measures") && count === 0) {
    return null;
  }
  return count.toLocaleString(locale.value);
};

/* A folded group still shows the count of the item inside it that has one.
   The measures count stays on its own item: the group keeps the number of
   recommendations. */
const groupBadge = (group: { items: Pick<NavItem, "badge">[] }) =>
  group.items
    .filter((item) => item.badge !== "measures")
    .map((item) => badgeText(item.badge))
    .find((text) => text) ?? null;

const currentProject = computed(() =>
  projectId.value
    ? (listed.value.find((project) => project.id === projectId.value) ??
      unscopedProjects.data.value?.projects.find(
        (project) => project.id === projectId.value,
      ) ??
      null)
    : null,
);

const switcherGroups = computed(() =>
  propertyGroups(listed.value, projectId.value, !!team.value),
);

const heading = (group: PropertyGroup) => {
  const title = groupTitle(group);
  return group.role ? `${title} · ${t(`access.role.${group.role}`)}` : title;
};

const groupTitle = (group: PropertyGroup) => {
  if (group.kind === "team") return team.value?.name ?? "";
  if (group.kind === "own") return t("nav.sidebar.myProperties");
  if (group.kind === "all") return t("nav.groups.properties");
  return t("nav.sidebar.sharedBy", {
    name: group.ownerName || t("nav.sidebar.unnamedOwner"),
  });
};

/* Folding by hand lasts until the next navigation, which reopens the group of
   the new page and closes the others. */
const manualGroups = ref<Record<string, boolean>>({});

watch(
  () => route.path,
  () => {
    manualGroups.value = {};
  },
);

const isOpen = (key: string) =>
  isNavGroupOpen(manualGroups.value, key, currentGroupKey.value);

const toggleGroup = (key: string) => {
  manualGroups.value = { ...manualGroups.value, [key]: !isOpen(key) };
};

const rowClass =
  "flex shrink-0 items-center gap-2.5 rounded-md px-2.5 transition-colors";

/* Outside a property: the way to the team page, for somebody who is in one. */
const rootNav = computed(() =>
  teams.value.length
    ? [
        ...globalNav.value,
        {
          to: localePath(teamPath(teams.value, team.value)),
          label: t("teams.title"),
          exact: false,
        },
      ]
    : globalNav.value,
);

/* The row says its role where its group's heading cannot. */
const rowRole = (group: PropertyGroup, role: ProjectSummary["role"]) =>
  (group.kind === "shared" || group.kind === "team") && !group.role && role
    ? t(`access.role.${role}`)
    : null;

const itemClass = (active: boolean, nested = false) => [
  rowClass,
  nested ? "h-[34px] text-[14px]" : "h-[38px] text-[14.5px]",
  active ? "bg-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg",
];
</script>

<template>
  <aside
    class="flex h-full flex-col overflow-y-auto overscroll-contain bg-shell px-3 pt-1.5 pb-3.5"
  >
    <div
      v-if="teams.length"
      class="shrink-0"
      :class="inProject ? 'mb-1' : 'mb-3 border-b border-line-soft pb-3'"
    >
      <AppTeamSwitcher @navigate="emit('navigate')" />
    </div>

    <!-- Property switcher. It names the property the navigation belongs to;
         leaving a project belongs here. -->
    <div v-if="inProject" class="mb-3 shrink-0 border-b border-line-soft pb-3">
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <button
            type="button"
            class="flex w-full cursor-pointer items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-hover"
          >
            <span
              class="grid size-[34px] shrink-0 place-items-center rounded-md border border-line bg-icon-bg text-fg-2"
            >
              <Icon name="lucide:globe" class="size-4" aria-hidden="true" />
            </span>
            <span class="min-w-0 flex-1">
              <span
                class="block truncate text-[14.5px] text-fg"
                :title="
                  currentProject
                    ? displayDomain(currentProject.domain)
                    : undefined
                "
              >
                {{
                  currentProject
                    ? displayDomain(currentProject.domain)
                    : t("nav.sidebar.selectProperty")
                }}
              </span>
              <!-- fg-2, not fg-3: 4.5:1 on the shell and its hover, light and dark. -->
              <span class="block truncate text-[12.5px] text-fg-2">
                {{ t("nav.sidebar.propertyCount", listed.length) }}
              </span>
            </span>
            <Icon
              name="lucide:chevrons-up-down"
              class="size-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="bottom"
          :collision-padding="8"
          class="w-[15rem]"
        >
          <template v-for="(group, index) in switcherGroups" :key="group.key">
            <DropdownMenuSeparator v-if="index > 0" />
            <DropdownMenuGroup>
              <DropdownMenuLabel
                class="text-[11px] font-normal wrap-anywhere text-muted-foreground"
              >
                {{ heading(group) }}
              </DropdownMenuLabel>
              <DropdownMenuItem
                v-if="group.kind === 'team' && !group.projects.length"
                disabled
              >
                {{ t("teams.noProperties") }}
              </DropdownMenuItem>
              <template v-for="project in group.projects" :key="project.id">
                <DropdownMenuItem
                  v-if="project.id === projectId"
                  disabled
                  class="data-[disabled]:opacity-100 max-md:min-h-11"
                  aria-current="page"
                >
                  <Icon name="lucide:globe" class="size-3.5" />
                  <span class="min-w-0 flex-1">
                    <span class="block wrap-anywhere">{{
                      displayDomain(project.domain)
                    }}</span>
                    <span
                      v-if="rowRole(group, project.role)"
                      class="block text-[12px] text-muted-foreground"
                    >
                      {{ rowRole(group, project.role) }}
                    </span>
                  </span>
                  <Icon name="lucide:check" class="size-3.5 text-accent-ink" />
                </DropdownMenuItem>
                <DropdownMenuItem v-else as-child class="max-md:min-h-11">
                  <NuxtLink
                    :to="localePath(`/project/${project.id}`)"
                    @click="emit('navigate')"
                  >
                    <Icon name="lucide:globe" class="size-3.5" />
                    <span class="min-w-0 flex-1">
                      <span class="block wrap-anywhere">{{
                        displayDomain(project.domain)
                      }}</span>
                      <span
                        v-if="rowRole(group, project.role)"
                        class="block text-[12px] text-muted-foreground"
                      >
                        {{ rowRole(group, project.role) }}
                      </span>
                    </span>
                  </NuxtLink>
                </DropdownMenuItem>
              </template>
            </DropdownMenuGroup>
          </template>
          <DropdownMenuSeparator />
          <DropdownMenuItem as-child class="max-md:min-h-11">
            <NuxtLink :to="localePath('/dashboard')" @click="emit('navigate')">
              <Icon name="lucide:panel-left" class="size-3.5" />
              {{
                team
                  ? t("nav.groups.properties")
                  : t("nav.sidebar.allProperties")
              }}
            </NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuItem as-child class="max-md:min-h-11">
            <NuxtLink
              :to="localePath('/dashboard?add=1')"
              @click="emit('navigate')"
            >
              <Icon name="lucide:plus" class="size-3.5" />
              {{ t("nav.sidebar.addProperty") }}
            </NuxtLink>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>

    <nav class="flex flex-col gap-0.5">
      <template v-if="inProject">
        <template
          v-for="entry in projectNav"
          :key="entry.kind === 'group' ? entry.key : entry.to"
        >
          <NuxtLink
            v-if="entry.kind === 'link'"
            :to="entry.to"
            :class="
              itemClass(isActive(entry.to, entry.exact, entry.excludePrefixes))
            "
            @click="emit('navigate')"
          >
            {{ entry.label }}
            <span
              v-if="badgeText(entry.badge)"
              class="ml-auto text-[12.5px] text-fg-2 tabular-nums"
            >
              {{ badgeText(entry.badge) }}
            </span>
          </NuxtLink>

          <div v-else class="flex flex-col">
            <button
              type="button"
              class="h-[38px] w-full cursor-pointer text-left text-[14.5px] select-none hover:bg-hover hover:text-fg"
              :class="[
                rowClass,
                entry.key === currentGroupKey ? 'text-fg' : 'text-fg-2',
              ]"
              :aria-expanded="isOpen(entry.key)"
              :aria-controls="groupId(entry.key)"
              @click="toggleGroup(entry.key)"
            >
              {{ entry.title }}
              <span
                v-if="!isOpen(entry.key) && groupBadge(entry)"
                class="ml-auto text-[12.5px] text-fg-2 tabular-nums"
              >
                {{ groupBadge(entry) }}
              </span>
              <Icon
                :name="
                  isOpen(entry.key)
                    ? 'lucide:chevron-down'
                    : 'lucide:chevron-right'
                "
                class="size-3.5 shrink-0 text-fg-3"
                :class="{ 'ml-auto': !groupBadge(entry) || isOpen(entry.key) }"
                aria-hidden="true"
              />
            </button>
            <div
              v-show="isOpen(entry.key)"
              :id="groupId(entry.key)"
              class="mt-0.5 mb-2 ml-[19px] flex flex-col gap-0.5 border-l border-line pl-[9px]"
            >
              <template v-for="item in entry.items" :key="item.to">
                <div
                  v-if="item.heading"
                  class="mt-1.5 px-2.5 pt-1 pb-0.5 text-[12px] text-fg-2"
                >
                  {{ item.heading }}
                </div>
                <NuxtLink
                  :to="item.to"
                  :class="
                    itemClass(
                      isActive(item.to, item.exact, item.excludePrefixes),
                      true,
                    )
                  "
                  @click="emit('navigate')"
                >
                  {{ item.label }}
                  <span
                    v-if="badgeText(item.badge)"
                    class="ml-auto text-[12.5px] text-fg-2 tabular-nums"
                  >
                    {{ badgeText(item.badge) }}
                  </span>
                </NuxtLink>
              </template>
            </div>
          </div>
        </template>
      </template>

      <template v-else>
        <NuxtLink
          v-for="item in rootNav"
          :key="item.to"
          :to="item.to"
          :class="[
            itemClass(isActive(item.to, item.exact)),
            teams.length && 'max-md:flex max-md:min-h-11 max-md:items-center',
          ]"
          @click="emit('navigate')"
        >
          {{ item.label }}
        </NuxtLink>
      </template>
    </nav>

    <!-- Gone as a whole, line included, when there is neither. -->
    <div class="mt-auto shrink-0 border-t border-line-soft pt-3 empty:hidden">
      <NuxtLink
        v-if="adminNav"
        :to="adminNav.to"
        :class="itemClass(isActive(adminNav.to), true)"
        @click="emit('navigate')"
      >
        <Icon name="lucide:shield" class="size-4 shrink-0" aria-hidden="true" />
        {{ adminNav.label }}
      </NuxtLink>
      <AppLegalLinks muted class="px-2.5 pt-2" />
    </div>
  </aside>
</template>
