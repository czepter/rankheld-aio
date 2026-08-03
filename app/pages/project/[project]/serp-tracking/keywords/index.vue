<script setup lang="ts">
import type { SerpFeatureFlag, TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { SERP_FETCH_FREQUENCIES, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

definePageMeta({ middleware: "auth", layout: "app", title: "Keywords" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, refresh } = await useAsyncData(
  `project-tracked-keywords:${projectId}`,
  () =>
    $fetch<{ keywords: TrackedKeywordDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords`,
      fetchOptions,
    ),
  { default: () => ({ keywords: [] }) },
);

const { data: pageOptions } = await useAsyncData(
  `project-pages-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] }) },
);

const { data: groupsData } = await useAsyncData(
  `tracked-keyword-groups-options:${projectId}`,
  () =>
    $fetch<{ groups: { id: string; name: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

const { events: projectEvents } = useProjectEvents(projectId);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    const latest = projectEvents.value.at(-1);
    if (latest?.type !== "serp-measurement-complete") return;

    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refresh();
    }, 1000);
  },
);

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});

const search = ref("");

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.keywordsPage.title") },
]);

const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  const rows = data.value.keywords;
  return term ? rows.filter((k) => k.keyword.toLowerCase().includes(term)) : rows;
});

// Keeps pending (not-yet-measured) keywords at the end regardless of the
// table's click-to-sort state, so the "position" column sort in
// AppPrototypeDataTable always operates on a stable pending-last order.
function sortedByPosition(rows: TrackedKeywordDto[]) {
  const withPosition = rows.filter((k) => typeof k.position === "number");
  const withoutPosition = rows.filter((k) => typeof k.position !== "number");
  withPosition.sort((a, b) => (a.position as number) - (b.position as number));
  return [...withPosition, ...withoutPosition];
}

const activeKeywords = computed(() =>
  sortedByPosition(filtered.value.filter((k) => k.active)),
);
const inactiveKeywords = computed(() => filtered.value.filter((k) => !k.active));

const keywordColumns = computed(() => [
  { key: "keyword", label: t("serp.keywordsPage.columns.keyword") },
  { key: "position", label: t("serp.keywordsPage.columns.position"), align: "right" as const },
  { key: "change", label: t("serp.keywordsPage.columns.change"), align: "right" as const },
  { key: "volume", label: t("serp.keywordsPage.columns.volume"), align: "right" as const },
  { key: "rankingUrl", label: t("serp.keywordsPage.columns.rankingUrl") },
  { key: "features", label: t("serp.keywordsPage.columns.features") },
  { key: "device", label: t("serp.keywordsPage.columns.device") },
  { key: "frequency", label: t("serp.keywordsPage.columns.frequency") },
  { key: "targetPage", label: t("serp.keywordsPage.columns.targetPage") },
  { key: "group", label: t("serp.keywordsPage.columns.group") },
  { key: "status", label: t("serp.keywordsPage.columns.status") },
  { key: "actions", label: t("serp.keywordsPage.columns.actions") },
]);

function rowFor(k: TrackedKeywordDto) {
  return {
    id: k.id,
    keyword: k.keyword,
    position: k.pending ? "—" : (k.position ?? "—"),
    change: k.change,
    volume: k.searchVolume,
    rankingUrl: k.rankingUrl,
    cannibalizationUrls: k.cannibalizationUrls,
    features: k.features,
    device: k.device === "mobile" ? t("serp.device.mobile") : t("serp.device.desktop"),
    frequency: k.fetchFrequency,
    targetPage: k.targetPageUrl ?? "",
    status: k.pending ? t("serp.rankings.pendingStatus") : t("serp.rankings.activeStatus"),
    actions: "",
  };
}

const keywordRows = computed(() => activeKeywords.value.map(rowFor));

function keywordById(id: string) {
  return data.value.keywords.find((k) => k.id === id);
}

async function setActive(keywordId: string, active: boolean) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keywordId)}`,
    { method: "PATCH", body: { active } },
  );
  await refresh();
}

async function setTargetPage(keywordId: string, targetPageId: string | null) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keywordId)}`,
    { method: "PATCH", body: { targetPageId } },
  );
  await refresh();
}

async function setGroup(keyword: TrackedKeywordDto, groupId: string | null) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keyword.id)}`,
    { method: "PATCH", body: { groupId } },
  );
  await refresh();
}

async function setFrequency(keywordId: string, fetchFrequency: SerpFetchFrequency) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keywordId)}`,
    { method: "PATCH", body: { fetchFrequency } },
  );
  await refresh();
}
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="$t('serp.keywordsPage.title')" :crumbs="crumbs">
      <template #actions>
        <AppTrackKeywordDialog :project-id="projectId" @tracked="refresh" />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="keywords-search" class="sr-only">{{ $t("serp.keywordsPage.searchPlaceholder") }}</label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="keywords-search"
              v-model="search"
              type="search"
              :placeholder="$t('serp.keywordsPage.searchPlaceholder')"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
        </template>
      </AppPrototypeToolbar>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="keywordColumns"
          :rows="keywordRows"
          :empty-text="$t('serp.keywordsPage.empty')"
        >
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="(row.change as number | null)" />
          </template>
          <template #cell-volume="{ row }">
            <AppSearchVolumeCell :volume="(row.volume as number | null)" />
          </template>
          <template #cell-rankingUrl="{ row }">
            <div v-if="row.rankingUrl" class="flex items-center gap-1.5 truncate">
              <span class="truncate text-xs text-muted-foreground" :title="(row.rankingUrl as string)">
                {{ (row.rankingUrl as string).replace(/^https?:\/\//i, "") }}
              </span>
              <Icon
                v-if="(row.cannibalizationUrls as string[]).length > 0"
                name="lucide:triangle-alert"
                class="size-3 shrink-0 text-warning"
                :title="
                  $t('serp.rankings.cannibalizationTooltip', {
                    url: (row.cannibalizationUrls as string[])[0],
                  })
                "
              />
            </div>
            <span v-else class="text-xs text-muted-foreground">—</span>
          </template>
          <template #cell-features="{ row }">
            <div class="flex flex-wrap gap-1">
              <AppSerpFeatureBadge
                v-for="feature in (row.features as SerpFeatureFlag[])"
                :key="feature"
                :feature="feature"
              />
              <span v-if="(row.features as SerpFeatureFlag[]).length === 0" class="text-xs text-muted-foreground">—</span>
            </div>
          </template>
          <template #cell-targetPage="{ row }">
            <select
              class="h-7 w-full max-w-48 rounded-sm border border-border bg-secondary px-2 text-xs"
              :value="pageOptions.pages.find((p) => p.url === keywordById(row.id as string)?.targetPageUrl)?.id ?? ''"
              @click.stop
              @change="setTargetPage(row.id as string, ($event.target as HTMLSelectElement).value || null)"
            >
              <option value="">{{ $t("serp.keywordsPage.targetPagePlaceholder") }}</option>
              <option v-for="p in pageOptions.pages" :key="p.id" :value="p.id">{{ p.url }}</option>
            </select>
          </template>
          <template #cell-group="{ row }">
            <select
              class="h-7 rounded-sm border border-border bg-secondary px-2 text-xs"
              :value="keywordById(row.id as string)?.groupId ?? ''"
              @click.stop
              @change="setGroup(keywordById(row.id as string)!, ($event.target as HTMLSelectElement).value || null)"
            >
              <option value="">—</option>
              <option v-for="g in groupsData.groups" :key="g.id" :value="g.id">
                {{ g.name }}{{ keywordById(row.id as string)?.groupId === g.id && !keywordById(row.id as string)?.groupIsManual ? ` (${$t("serp.keywordsPage.groupRuleMatched")})` : "" }}
              </option>
            </select>
          </template>
          <template #cell-frequency="{ row }">
            <select
              class="h-7 rounded-sm border border-border bg-secondary px-2 text-xs"
              :value="row.frequency"
              @click.stop
              @change="setFrequency(row.id as string, ($event.target as HTMLSelectElement).value as SerpFetchFrequency)"
            >
              <option v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
                {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
              </option>
            </select>
          </template>
          <template #cell-actions="{ row }">
            <Button variant="outline" size="sm" @click.stop="setActive(row.id as string, false)">
              {{ $t("serp.keywordsPage.deactivate") }}
            </Button>
          </template>
        </AppPrototypeDataTable>
      </div>

      <div v-if="inactiveKeywords.length > 0" class="prototype-card overflow-hidden opacity-60">
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">
            {{ $t("serp.keywordsPage.inactiveSectionTitle") }} ({{ inactiveKeywords.length }})
          </h2>
        </div>
        <ul class="divide-y divide-border">
          <li
            v-for="k in inactiveKeywords"
            :key="k.id"
            class="flex items-center justify-between px-4 py-2.5 text-sm"
          >
            <span>{{ k.keyword }}</span>
            <Button variant="outline" size="sm" @click="setActive(k.id, true)">
              {{ $t("serp.keywordsPage.reactivate") }}
            </Button>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>
