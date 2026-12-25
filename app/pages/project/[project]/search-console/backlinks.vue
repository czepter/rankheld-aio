<script setup lang="ts">
import type {
  BingCrawlResponse,
  BingLinkCountsResponse,
} from "~~/shared/types/bing";
import {
  bingPagePath,
  snapshotChange,
  strongestPage,
} from "~/utils/bing-crawl-view";
import { formatBingCount } from "~/utils/bing-section";
import { dayWithYear } from "~/utils/gsc-period";
import { projectPagePath } from "~/utils/project-page-paths";
import {
  combineStates,
  sectionState,
  type SectionKpi,
} from "~/utils/section-state";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.searchConsole.backlinks",
});

/* Inbound links as Bing counts them: the project's own pages by link count,
   and on request the pages that link to one of them. */

const route = useRoute();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const listLabels = useRhListLabels();

const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);
if (!project.value) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}
useHead({ title: () => `Backlinks – ${project.value?.name ?? ""}` });

const [linksRequest, crawlRequest] = await Promise.all([
  useSectionResource<BingLinkCountsResponse>(
    projectId,
    "bing/link-counts",
    "limit=500",
  ),
  useSectionResource<BingCrawlResponse>(projectId, "bing/crawl"),
]);

const links = computed(() =>
  linksRequest.data.value?.connected ? linksRequest.data.value : null,
);
const crawl = computed(() =>
  crawlRequest.data.value?.connected ? crawlRequest.data.value : null,
);
const state = computed(() =>
  combineStates(
    sectionState(linksRequest.status.value, linksRequest.data.value),
    sectionState(crawlRequest.status.value, crawlRequest.data.value),
  ),
);
const empty = computed(
  () => state.value === "ready" && (links.value?.links.length ?? 0) === 0,
);

const kpis = computed<SectionKpi[]>(() => {
  const series = crawl.value?.links.series ?? [];
  const strongest = strongestPage(links.value?.links ?? []);
  const withChange = (
    change: ReturnType<typeof snapshotChange>,
  ): Pick<SectionKpi, "change" | "tone"> => ({
    change: change?.text ?? null,
    tone: change?.tone ?? "neutral",
  });
  return [
    {
      key: "pagesWithLinks",
      label: t("bing.backlinks.pagesWithLinks"),
      value: formatBingCount(links.value?.total ?? null, locale.value),
      ...withChange(snapshotChange(series, "pages", locale.value)),
    },
    {
      key: "totalLinks",
      label: t("bing.backlinks.totalLinks"),
      value: formatBingCount(crawl.value?.links.total ?? null, locale.value),
      ...withChange(snapshotChange(series, "total", locale.value)),
    },
    {
      key: "strongest",
      label: t("bing.backlinks.strongest"),
      value: strongest?.path ?? "—",
      change: null,
      tone: "neutral",
      note: strongest
        ? t("bing.backlinks.strongestLinks", {
            count: formatBingCount(strongest.count, locale.value),
          })
        : undefined,
    },
  ];
});

const meta = computed(() =>
  links.value?.capturedOn
    ? t("bing.backlinks.ownMeta", {
        date: dayWithYear(links.value.capturedOn, locale.value),
      })
    : undefined,
);

const columns = computed(() => [
  { key: "page", label: t("bing.backlinks.page") },
  {
    key: "linkCount",
    label: t("bing.backlinks.inLinks"),
    align: "right" as const,
  },
  {
    key: "toggle",
    label: "",
    ariaLabel: t("bing.backlinks.show"),
    align: "right" as const,
    sortable: false,
  },
]);
const rows = computed(() =>
  (links.value?.links ?? []).map((row) => ({
    page: bingPagePath(row.url),
    url: row.url,
    pageId: row.pageId,
    linkCount: row.linkCount,
    toggle: "",
  })),
);
const totalText = computed(() =>
  links.value && links.value.total > links.value.links.length
    ? formatBingCount(links.value.total, locale.value)
    : null,
);

const open = ref<Set<string>>(new Set());
const isOpen = (url: unknown) => open.value.has(String(url));
function toggle(url: unknown) {
  const next = new Set(open.value);
  const key = String(url);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  open.value = next;
}

const pageTo = (id: string, url: string) =>
  localePath(projectPagePath(projectId, { id, url }));
</script>

<template>
  <div class="px-4 pt-5 pb-14 md:px-[34px] md:pt-[30px]">
    <RhPageHeader :title="$t('bing.backlinks.title')" />

    <BingConnectGate :project-id="projectId" class="mt-[30px]">
      <RhCard v-if="state !== 'ready'" :data-section-state="state">
        <p
          class="text-sm"
          :class="state === 'failed' ? 'text-destructive' : 'text-fg-2'"
          :role="state === 'failed' ? 'alert' : undefined"
        >
          {{ state === "failed" ? $t("bing.loadFailed") : $t("bing.loading") }}
        </p>
      </RhCard>
      <RhCard v-else-if="empty" class="text-sm text-fg-2">
        {{ $t("bing.backlinks.noLinks") }}
      </RhCard>

      <template v-else>
        <RhKpiStrip class="xl:[&_dl]:grid-cols-3" :kpis="kpis" />

        <section class="mt-10">
          <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2 class="text-[17px] font-medium text-fg">
              {{ $t("bing.backlinks.own") }}
            </h2>
            <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">{{
              meta
            }}</span>
          </div>

          <RhListTable
            :columns="columns"
            :rows="rows"
            :state="state"
            :total-text="totalText"
            :initial-sort="{ columnKey: 'linkCount', direction: 'desc' }"
            :has-row-detail="(row: Record<string, unknown>) => isOpen(row.url)"
            :empty-text="$t('bing.backlinks.noLinks')"
            :labels="listLabels"
            data-bing-backlinks
          >
            <template #cell-page="{ row }">
              <NuxtLink
                v-if="row.pageId"
                :to="pageTo(String(row.pageId), String(row.url))"
                class="rh-clip rh-clip-min rh-link font-mono"
                :title="String(row.url)"
              >
                {{ row.page }}
              </NuxtLink>
              <span
                v-else
                class="rh-clip rh-clip-min font-mono"
                :title="String(row.url)"
              >
                {{ row.page }}
              </span>
            </template>
            <template #cell-linkCount="{ row }">
              {{ formatBingCount(row.linkCount as number, locale) }}
            </template>
            <template #cell-toggle="{ row }">
              <button
                type="button"
                class="rh-link cursor-pointer"
                :aria-expanded="isOpen(row.url)"
                @click="toggle(row.url)"
              >
                {{
                  isOpen(row.url)
                    ? $t("bing.backlinks.hide")
                    : $t("bing.backlinks.show")
                }}
              </button>
            </template>
            <template #row-detail="{ row }">
              <BingUrlLinks
                :key="String(row.url)"
                :project-id="projectId"
                :url="String(row.url)"
              />
            </template>
          </RhListTable>
        </section>
      </template>
    </BingConnectGate>
  </div>
</template>
