<script setup lang="ts">
import type {
  SerpFeatureFlag,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Gruppe" });

type NullableNumber = number | null;

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;

// Same SSR-cookie-forwarding + explicit `default` fix as groups/index.vue —
// without both, a direct/refresh load 401s server-side and `data` was
// `undefined` (no default was ever set here), risking a template crash on
// `data.keywords` instead of just rendering empty.
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, refresh } = await useAsyncData(
  `tracked-keyword-group:${projectId}:${groupId}`,
  () =>
    $fetch<{ id: string; name: string; keywords: TrackedKeywordDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups/${encodeURIComponent(groupId)}`,
      fetchOptions,
    ),
  { default: () => ({ id: groupId, name: "", keywords: [] }) },
);

const bulkFrequency = ref<SerpFetchFrequency>("medium");
const applyingBulkFrequency = ref(false);

async function applyBulkFrequency() {
  const ids = data.value.keywords.map((k) => k.id);
  if (ids.length === 0) return;
  applyingBulkFrequency.value = true;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/bulk-frequency`,
      { method: "POST", body: { ids, fetchFrequency: bulkFrequency.value } },
    );
    await refresh();
  } finally {
    applyingBulkFrequency.value = false;
  }
}

async function removeFromGroup(keywordId: string) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keywordId)}`,
    { method: "PATCH", body: { groupId: null } },
  );
  await refresh();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  {
    label: t("serp.groups.title"),
    to: localePath(`/project/${projectId}/serp-tracking/keywords/groups`),
  },
  { label: data.value.name },
]);

const columns = computed(() => [
  { key: "keyword", label: t("serp.keywordsPage.columns.keyword") },
  {
    key: "position",
    label: t("serp.keywordsPage.columns.position"),
    align: "right" as const,
  },
  {
    key: "change",
    label: t("serp.keywordsPage.columns.change"),
    align: "right" as const,
  },
  {
    key: "volume",
    label: t("serp.keywordsPage.columns.volume"),
    align: "right" as const,
  },
  { key: "rankingUrl", label: t("serp.keywordsPage.columns.rankingUrl") },
  { key: "features", label: t("serp.keywordsPage.columns.features") },
  { key: "device", label: t("serp.keywordsPage.columns.device") },
  { key: "membership", label: "" },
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
    device:
      k.device === "mobile"
        ? t("serp.device.mobile")
        : t("serp.device.desktop"),
    // TableCellValue has no boolean variant — encode as a string sentinel.
    groupIsManual: k.groupIsManual ? "manual" : "rule",
  };
}

const rows = computed(() => data.value.keywords.map(rowFor));
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="data.name" :crumbs="crumbs" />
    <section class="prototype-content space-y-4">
      <div class="prototype-card flex items-center gap-3 p-4">
        <select
          v-model="bulkFrequency"
          class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm"
        >
          <option
            v-for="tier in SERP_FETCH_FREQUENCIES"
            :key="tier"
            :value="tier"
          >
            {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </option>
        </select>
        <Button :disabled="applyingBulkFrequency" @click="applyBulkFrequency">
          {{ $t("serp.groupDetail.setFrequencyLabel") }}
        </Button>
      </div>

      <AppEmptyState
        v-if="data.keywords.length === 0"
        icon="lucide:tag"
        :title="$t('serp.groups.detail.emptyStateTitle')"
      />
      <div v-else class="prototype-card overflow-hidden">
        <AppPrototypeDataTable :columns="columns" :rows="rows">
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="row.change as NullableNumber" />
          </template>
          <template #cell-volume="{ row }">
            <AppSearchVolumeCell :volume="row.volume as NullableNumber" />
          </template>
          <template #cell-rankingUrl="{ row }">
            <div
              v-if="row.rankingUrl"
              class="flex items-center gap-1.5 truncate"
            >
              <span
                class="truncate text-xs text-muted-foreground"
                :title="row.rankingUrl as string"
              >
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
                v-for="feature in row.features as SerpFeatureFlag[]"
                :key="feature"
                :feature="feature"
              />
              <span
                v-if="(row.features as SerpFeatureFlag[]).length === 0"
                class="text-xs text-muted-foreground"
                >—</span
              >
            </div>
          </template>
          <template #cell-membership="{ row }">
            <Button
              v-if="row.groupIsManual === 'manual'"
              variant="outline"
              size="sm"
              @click.stop="removeFromGroup(row.id as string)"
            >
              {{ $t("serp.groups.detail.removeFromGroup") }}
            </Button>
            <span v-else class="text-xs italic text-muted-foreground">{{
              $t("serp.groups.detail.ruleBasedLabel")
            }}</span>
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
