<script setup lang="ts">
import { useAnalyticsAccess } from "~/composables/useAnalyticsAccess";
import {
  bingNavDot,
  searchPerformanceDot,
  useBingStatus,
} from "~/composables/useBingStatus";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { syncNavDot } from "~/utils/project-syncs-state";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "settingsNav.title",
});

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

/* Shares its requests with the Search Performance sub-page. */
const { data: syncOverview } = await useProjectSyncOverview(projectId);
const { data: bingStatus } = useBingStatus(projectId);
/* Members exist only while teams are on. */
const { teamsEnabled, can } = useProjectCapabilities();
const { visible: analyticsVisible } = useAnalyticsAccess();
const searchConsoleDot = computed(() =>
  searchPerformanceDot(
    syncNavDot(syncOverview.value.property),
    bingNavDot(bingStatus.value),
  ),
);

const base = `/project/${projectId}/settings`;
const entries = computed(() => [
  {
    key: "search-console",
    label: t("settingsNav.searchPerformance"),
    to: localePath(`${base}/search-console`),
    dot: searchConsoleDot.value,
  },
  {
    key: "serp-tracking",
    label: "SERP Tracking",
    to: localePath(`${base}/serp-tracking`),
    dot: null,
  },
  ...(analyticsVisible.value
    ? [
        {
          key: "analytics",
          label: t("settingsNav.analytics"),
          to: localePath(`${base}/analytics`),
          dot: null,
        },
      ]
    : []),
  {
    key: "indexnow",
    label: t("settingsNav.indexnow"),
    to: localePath(`${base}/indexnow`),
    dot: null,
  },
  {
    key: "brand",
    label: t("settingsNav.brand"),
    to: localePath(`${base}/brand`),
    dot: null,
  },
  {
    key: "costs",
    label: t("settingsNav.costs"),
    to: localePath(`${base}/costs`),
    dot: null,
  },
  ...(teamsEnabled.value
    ? [
        {
          key: "members",
          label: t("members.title"),
          to: localePath(`${base}/members`),
          dot: null,
        },
      ]
    : []),
  ...(can("share.manage")
    ? [
        {
          key: "sharing",
          label: t("sharing.title"),
          to: localePath(`${base}/sharing`),
          dot: null,
        },
      ]
    : []),
  {
    key: "project",
    label: t("settingsNav.project"),
    to: localePath(`${base}/project`),
    dot: null,
  },
]);

const current = computed(() =>
  entries.value.find((entry) => route.path.startsWith(entry.to)),
);

const crumbs = computed(() => [
  { label: t("settingsNav.overview"), to: localePath(`/project/${projectId}`) },
  current.value
    ? { label: t("settingsNav.title"), to: localePath(base) }
    : { label: t("settingsNav.title") },
  ...(current.value ? [{ label: current.value.label }] : []),
]);

const DOT_CLASS = {
  ok: "bg-green",
  warn: "bg-amber",
  blue: "bg-blue",
  bad: "bg-red",
  neutral: "bg-fg-3",
} as const;
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="t('settingsNav.title')" :crumbs="crumbs" />

    <section
      class="prototype-content grid grid-cols-1 items-start gap-6 md:grid-cols-[190px_minmax(0,1fr)] md:gap-10"
    >
      <nav :aria-label="t('settingsNav.title')" data-settings-nav>
        <ul class="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
          <li v-for="entry in entries" :key="entry.key">
            <NuxtLink
              :to="entry.to"
              class="flex items-center gap-2 rounded-md px-3 py-2 text-[14.5px] whitespace-nowrap no-underline transition-colors hover:bg-hover"
              :class="
                current?.key === entry.key
                  ? 'bg-active font-medium text-fg'
                  : 'text-fg-2'
              "
              :aria-current="current?.key === entry.key ? 'page' : undefined"
            >
              {{ entry.label }}
              <span
                v-if="entry.dot"
                class="size-2 rounded-full"
                :class="DOT_CLASS[entry.dot]"
                :data-nav-dot="entry.dot"
                aria-hidden="true"
              />
            </NuxtLink>
          </li>
        </ul>
      </nav>

      <div class="max-w-[880px] min-w-0">
        <!-- A refused analytics sign-in lands here. -->
        <p
          v-if="route.query.ga === 'disabled'"
          class="mb-6 rounded-xl bg-amber-bg px-4 py-3 text-sm text-amber"
          role="alert"
        >
          {{ t("analyticsUi.connectDisabled") }}
        </p>
        <NuxtPage />
      </div>
    </section>
  </div>
</template>
