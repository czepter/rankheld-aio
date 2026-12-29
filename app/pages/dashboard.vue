<script setup lang="ts">
import type { UserActivityResponse } from "~~/shared/types/user-activity";
import type { UserUsageResponse } from "~~/shared/types/user-usage";
import {
  PROJECTS_DATA_KEY,
  useProjectList,
} from "~/composables/useProjectData";
import { useTeams } from "~/composables/useTeams";
import { openCreatedProject } from "~/utils/open-created-project";
import { displayDomain } from "~/utils/prototype-format";
import {
  SEARCH_FROM_PROPERTIES,
  activityAreaLabel,
  activityWhatLabel,
  formatActivityTime,
  propertyCard,
} from "~/utils/property-card";
import { localeNumber } from "~~/shared/utils/locale-tag";
import { sectionState, stateText } from "~/utils/section-state";
import {
  expiredSignIn,
  gscOauthNotice,
  withoutExpiredSignIn,
  withoutGscOauthNotice,
  type ExpiredSignIn,
  type GscOauthNotice,
} from "~/utils/gsc-oauth-notice";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.groups.properties",
});

/* The team chosen in the sidebar narrows the list server-side via ?team=. */
const teamList = useTeams();
await teamList.ready;
const team = teamList.selected;
const teamCuid = computed(() => team.value?.cuid ?? null);
const teamQuery = () => (teamCuid.value ? { team: teamCuid.value } : undefined);
const projectList = await useProjectList(teamCuid);
const projects = computed(() => projectList.data.value.projects);
const projectsStatus = computed(() => projectList.status.value);
const projectsState = computed(() =>
  sectionState(projectsStatus.value, projects.value),
);
const listed = projects;
const { t, locale } = useI18n();
const formatCount = localeNumber({});

/* "Verbrauch". Fetched in the browser alone and not awaited, so it never holds
   up or breaks the list above it. */
const { data: usage, status: usageStatus } = useAsyncData(
  computed(() => `user-usage:${teamCuid.value ?? "all"}`),
  () =>
    $fetch<UserUsageResponse>("/api/user/usage", {
      query: teamQuery(),
    }),
  { server: false, default: () => null as UserUsageResponse | null },
);
const usageState = computed(() => sectionState(usageStatus.value, usage.value));
const usageScope = computed(() =>
  team.value
    ? t("dashboard.usage.teamScope", { team: team.value.name })
    : t("dashboard.usage.scope"),
);
const usageRows = computed(() =>
  usageState.value === "ready"
    ? [
        {
          label: t("dashboard.usage.keywords"),
          value: formatCount(usage.value!.trackedKeywords, locale.value),
        },
        {
          label: t("dashboard.usage.pages"),
          value: formatCount(usage.value!.pages, locale.value),
        },
      ]
    : [],
);

/* "Letzte Aktivität". Loaded like the usage: in the browser, not awaited. */
const { data: activity, status: activityStatus } = useAsyncData(
  computed(() => `user-activity:${teamCuid.value ?? "all"}`),
  () =>
    $fetch<UserActivityResponse>("/api/user/activity", {
      query: teamQuery(),
    }),
  { server: false, default: () => null as UserActivityResponse | null },
);
const activityState = computed(() =>
  sectionState(activityStatus.value, activity.value),
);
const activityRows = computed(() =>
  activityState.value === "ready"
    ? activity.value!.items.map((item) => ({
        key: `${item.at}-${item.project.id}-${item.what}`,
        time: formatActivityTime(item.at, locale.value),
        text: `${item.project.name} · ${activityWhatLabel(item.what, t)}`,
        area: activityAreaLabel(item.area),
      }))
    : [],
);

const TREND_CLASS = {
  up: "text-green",
  down: "text-red",
  flat: "text-fg-2",
} as const;

const search = ref("");
const showSearch = computed(
  () => listed.value.length >= SEARCH_FROM_PROPERTIES,
);
const localePath = useLocalePath();
const route = useRoute();
const router = useRouter();
const { $toast } = useNuxtApp();
const showCreateDialog = ref(route.query.add === "1");

/* Google sent the user back without a connection. Read once, then taken out
   of the URL so a reload or a shared link does not repeat it. */
const gscNotice = ref<GscOauthNotice | null>(null);
/* Analytics or Bing came back expired without a project to return to. */
const expiredNotice = ref<ExpiredSignIn | null>(null);
onMounted(() => {
  expiredNotice.value = expiredSignIn(route.query);
  if (expiredNotice.value) {
    void router.replace({ query: withoutExpiredSignIn(route.query) });
  }
  gscNotice.value = gscOauthNotice(
    route.query,
    projects.value.map((project) => ({
      id: project.id,
      synced: propertyCard(project, t, locale.value).synced,
    })),
    locale.value,
  );
  if (route.query.gsc !== undefined) {
    void router.replace({ query: withoutGscOauthNotice(route.query) });
  }
});
const createLoading = ref(false);
const newProjectUrl = ref("");
const newProjectName = ref("");

const filteredProjects = computed(() => {
  const query = showSearch.value ? search.value.trim().toLowerCase() : "";

  if (!query) {
    return listed.value;
  }

  return listed.value.filter((project) =>
    project.domain.toLowerCase().includes(query),
  );
});

const cards = computed(() =>
  filteredProjects.value.map((project) => ({
    id: project.id,
    domain: displayDomain(project.domain),
    ...propertyCard(project, t, locale.value),
  })),
);

/* An empty list is only said once the request has answered. */
const notice = computed(() => {
  if (projectsState.value !== "ready") {
    return stateText(projectsState.value, t);
  }
  if (team.value && listed.value.length === 0) {
    return t("teams.emptyList", { team: team.value.name });
  }
  if (projects.value.length === 0) return t("dashboard.empty");
  return cards.value.length === 0 ? t("dashboard.noMatch") : null;
});

const createProject = async () => {
  createLoading.value = true;
  try {
    const result = await $fetch<{ project: { id: string } }>("/api/projects", {
      method: "POST",
      body: {
        rootUrl: newProjectUrl.value,
        name: newProjectName.value || undefined,
      },
    });
    const path = localePath(`/project/${result.project.id}`);
    await openCreatedProject({
      reloadProjects: async () => {
        await Promise.all([
          projectList.refresh(),
          refreshNuxtData(PROJECTS_DATA_KEY),
        ]);
      },
      isListed: () =>
        projects.value.some((project) => project.id === result.project.id),
      open: ({ fullLoad }) =>
        fullLoad ? navigateTo(path, { external: true }) : router.push(path),
    });
  } catch (error) {
    $toast.error(t("dashboard.create.failed"), {
      description:
        error instanceof Error
          ? error.message
          : t("dashboard.create.failedHint"),
    });
  } finally {
    createLoading.value = false;
  }
};
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader :title="t('nav.groups.properties')">
      <template #actions>
        <RhChip v-if="team" data-team-filter>
          <Icon name="lucide:users" class="size-3.5" aria-hidden="true" />
          {{ t("teams.chip", { team: team.name }) }}
        </RhChip>
        <RhSearchField
          v-if="showSearch"
          v-model="search"
          :label="t('dashboard.searchLabel')"
        />
        <RhButton @click="showCreateDialog = true">
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
          {{ t("nav.sidebar.addProperty") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <div
      v-if="gscNotice"
      role="alert"
      class="mt-[30px] flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-bg px-4 py-3"
      data-gsc-oauth-notice
    >
      <p class="text-sm text-amber">
        {{ t(gscNotice.expired ? "gscOauth.expired" : "gscOauth.cancelled") }}
      </p>
      <AppCapabilityGate
        v-if="gscNotice.reconnect"
        capability="google.connect"
        :project-id="gscNotice.reconnect.projectId"
      >
        <a
          :href="gscNotice.reconnect.href"
          class="shrink-0 rounded-md border border-amber/50 px-3 py-1.5 text-sm font-medium text-amber hover:bg-amber/10 focus-visible:outline-2 focus-visible:outline-ring"
        >
          {{ t("gscOauth.reconnect") }}
        </a>
      </AppCapabilityGate>
    </div>

    <div
      v-if="expiredNotice"
      role="alert"
      class="mt-[30px] rounded-xl bg-amber-bg px-4 py-3"
      data-expired-sign-in-notice
    >
      <p class="text-sm text-amber">
        {{
          t(
            expiredNotice === "bing"
              ? "bing.settings.errors.signInExpired"
              : "analyticsUi.setup.signInExpired",
          )
        }}
      </p>
    </div>

    <RhCard v-if="notice !== null" class="mt-[30px]">
      <p
        class="text-sm text-fg-2"
        :role="projectsState === 'failed' ? 'alert' : undefined"
      >
        {{ notice }}
      </p>
    </RhCard>

    <ul v-else class="mt-[30px] grid gap-[22px] md:grid-cols-2 xl:grid-cols-3">
      <li v-for="card in cards" :key="card.id" class="min-w-0">
        <!-- The whole card is the one link: no control sits inside it. -->
        <NuxtLink
          :to="
            localePath(
              card.synced
                ? `/project/${card.id}`
                : `/project/${card.id}/settings/search-console`,
            )
          "
          class="flex h-full flex-col rounded-xl px-[22px] pt-5 pb-[18px] no-underline focus-visible:outline-2 focus-visible:outline-ring"
          :class="
            card.synced
              ? 'bg-card shadow-card hover:bg-card-2'
              : 'border border-dashed border-dash'
          "
        >
          <span class="flex items-center gap-2.5">
            <span
              class="grid size-[30px] shrink-0 place-items-center rounded-md border border-line bg-raised text-fg-2"
            >
              <Icon name="lucide:globe" class="size-4" aria-hidden="true" />
            </span>
            <span
              :title="card.domain"
              class="min-w-0 flex-1 truncate text-base font-medium"
              :class="card.synced ? 'text-fg' : 'text-fg-2'"
            >
              {{ card.domain }}
            </span>
            <RhChip :tone="card.chip.tone">{{ card.chip.text }}</RhChip>
          </span>

          <template v-if="card.synced">
            <span class="mt-5 flex items-end justify-between gap-4">
              <span class="min-w-0">
                <span
                  class="block text-[30px] leading-none font-medium text-fg"
                >
                  {{ card.clicks }}
                </span>
                <span class="mt-1.5 block text-[13px] text-fg-2">
                  {{ t("dashboard.clicks") }}
                  <template v-if="card.trend">
                    ·
                    <span :class="TREND_CLASS[card.trend.tone]">{{
                      card.trend.text
                    }}</span>
                  </template>
                </span>
              </span>
              <span class="w-[130px] shrink-0 [&>svg]:mt-0">
                <RhSparkline :values="card.daily" />
              </span>
            </span>
            <span
              class="mt-3.5 flex flex-wrap gap-x-3.5 gap-y-1 border-t border-line-soft pt-3 text-[13px] text-fg-2"
            >
              <span v-for="count in card.counts" :key="count.key">{{
                count.text
              }}</span>
            </span>
          </template>
          <template v-else>
            <span class="mt-5 block text-sm leading-normal text-fg-2">
              {{ t("dashboard.pending") }}
            </span>
            <AppCapabilityGate
              capability="google.connect"
              :project-id="card.id"
            >
              <span class="mt-4 block">
                <span
                  class="inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-[13px] font-medium whitespace-nowrap text-fg"
                >
                  <Icon
                    name="lucide:plug"
                    class="size-3.5"
                    aria-hidden="true"
                  />
                  {{ t("dashboard.connect") }}
                </span>
              </span>
            </AppCapabilityGate>
          </template>
        </NuxtLink>
      </li>
    </ul>

    <div class="mt-12 grid gap-x-14 gap-y-10 lg:grid-cols-2">
      <RhRowList
        :title="t('dashboard.usage.title')"
        :link-to="localePath('/account')"
        :link-label="t('dashboard.usage.link')"
      >
        <RhRow
          v-for="row in usageRows"
          :key="row.label"
          :primary="row.label"
          :secondary="usageScope"
          :value="row.value"
          wrap
        />
        <p
          v-if="usageState !== 'ready'"
          class="py-3.5 text-sm text-fg-2"
          :role="usageState === 'failed' ? 'alert' : undefined"
        >
          {{ stateText(usageState, t) }}
        </p>
      </RhRowList>

      <RhRowList :title="t('dashboard.activity.title')">
        <RhRow
          v-for="item in activityRows"
          :key="item.key"
          :primary="item.time"
          :secondary="item.text"
          wrap
        >
          <template #chip>
            <RhChip>{{ item.area }}</RhChip>
          </template>
        </RhRow>
        <p
          v-if="activityState !== 'ready' || activityRows.length === 0"
          class="py-3.5 text-sm text-fg-2"
          :role="activityState === 'failed' ? 'alert' : undefined"
        >
          {{
            activityState === "ready"
              ? t("dashboard.activity.empty")
              : stateText(activityState, t)
          }}
        </p>
      </RhRowList>
    </div>

    <!-- One way in. The inline form was a second. -->
    <Dialog v-model:open="showCreateDialog">
      <DialogContent class="sm:max-w-[30rem]">
        <DialogHeader>
          <DialogTitle>{{ t("nav.sidebar.addProperty") }}</DialogTitle>
          <DialogDescription>
            {{ t("dashboard.create.description") }}
          </DialogDescription>
        </DialogHeader>
        <form class="grid gap-4" @submit.prevent="createProject">
          <div class="grid gap-2">
            <Label for="new-property-url">{{
              t("dashboard.create.url")
            }}</Label>
            <Input
              id="new-property-url"
              v-model="newProjectUrl"
              type="text"
              placeholder="https://example.com"
              required
            />
          </div>
          <div class="grid gap-2">
            <Label for="new-property-name">{{
              t("dashboard.create.name")
            }}</Label>
            <Input
              id="new-property-name"
              v-model="newProjectName"
              type="text"
              :placeholder="t('dashboard.create.namePlaceholder')"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              @click="showCreateDialog = false"
            >
              {{ t("dashboard.create.cancel") }}
            </Button>
            <Button type="submit" :loading="createLoading">{{
              t("dashboard.create.submit")
            }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
