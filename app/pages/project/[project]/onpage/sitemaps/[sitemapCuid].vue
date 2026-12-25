<script setup lang="ts">
import type { SitemapRow, SitemapStatus } from "~/composables/useProjectData";
import type { RhChipTone, RhFact, RhKpiItem } from "~/utils/rh-types";
import {
  DETAIL_SPLIT_CLASS,
  formatCount,
  formatIsoDay,
  formatPercentNumber,
  urlPath,
} from "~~/shared/utils/detail-format";
import { sitemapSourcesLabel } from "~/utils/sitemap-source";
import { searchConsoleSent } from "~/utils/sitemap-search-console";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "pageTitles.sitemapDetails",
});

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const sitemapCuid = route.params.sitemapCuid as string;
const actions = useSitemapActions(projectId);
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

/* Its own request without a default, so a failed list is not "not found". */
const request = useAsyncData(`detail-sitemaps:${projectId}`, () =>
  $fetch<{ sitemaps: SitemapRow[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/sitemaps`,
    { headers },
  ),
);
await request;

const selectedSitemap = computed<SitemapRow | null>(
  () =>
    request.data.value?.sitemaps.find(
      (sitemap) => sitemap.cuid === sitemapCuid,
    ) ?? null,
);

const state = computed(() => {
  if (selectedSitemap.value) return "ready";
  if (request.error.value) return "error";
  return request.data.value ? "notfound" : "loading";
});

const title = computed(() => {
  /* A failed or running request must not read as a missing sitemap. */
  if (!selectedSitemap.value) {
    return t(
      state.value === "notfound"
        ? "detail.sitemap.notFoundTitle"
        : "detail.sitemap.title",
    );
  }
  return urlPath(selectedSitemap.value.url);
});
useHead({ title: () => title.value });

const listPath = localePath(`/project/${projectId}/onpage/sitemaps`);
const crumbs = computed(() => [
  { label: "OnPage", to: localePath(`/project/${projectId}/onpage`) },
  { label: "Sitemaps", to: listPath },
]);

const STATUS_TONE: Record<SitemapStatus, RhChipTone> = {
  ok: "ok",
  warn: "warn",
  error: "bad",
};

const isIgnored = computed(() => selectedSitemap.value?.state === "ignored");

async function remove() {
  if (await actions.remove(sitemapCuid)) await navigateTo(listPath);
}

const day = (value: string | undefined) => (value ? formatIsoDay(value) : null);

const kpis = computed<RhKpiItem[]>(() => {
  const sitemap = selectedSitemap.value;
  if (!sitemap) return [];
  const items: RhKpiItem[] = [
    {
      key: "discovered",
      label: t("detail.sitemap.discovered"),
      value: formatCount(sitemap.discovered),
    },
    {
      key: "indexed",
      label: t("detail.sitemap.indexed"),
      value: formatCount(sitemap.indexed),
    },
  ];
  /* A share of nothing is not a number. */
  if (sitemap.discovered > 0) {
    items.push({
      key: "share",
      label: t("detail.sitemap.share"),
      value: formatPercentNumber((sitemap.indexed / sitemap.discovered) * 100),
      unit: "%",
      meter: (sitemap.indexed / sitemap.discovered) * 100,
    });
  }
  const lastRead = day(sitemap.lastRead);
  if (lastRead) {
    items.push({
      key: "lastRead",
      label: t("detail.sitemap.lastRead"),
      value: lastRead,
    });
  }
  return items;
});

const facts = computed<RhFact[]>(() => {
  const sitemap = selectedSitemap.value;
  if (!sitemap) return [];
  const fact = (key: string, value: string) => ({
    key,
    label: t(`detail.sitemap.${key}`),
    value,
  });
  return [
    fact("source", sitemapSourcesLabel(t, sitemap.sources)),
    fact(
      "readState",
      t(
        isIgnored.value
          ? "detail.sitemap.readStateOff"
          : "detail.sitemap.readStateOn",
      ),
    ),
    fact("fetchStatus", t(`detail.sitemap.status.${sitemap.status}`)),
    fact("lastRead", day(sitemap.lastRead) ?? t("detail.sitemap.neverRead")),
    ...(sitemap.searchConsole
      ? [
          fact("sc.sent", searchConsoleSent(t, sitemap.searchConsole)),
          fact(
            "sc.googleRead",
            day(sitemap.searchConsole.lastRead) ??
              t("detail.sitemap.sc.notReadByGoogle"),
          ),
          ...(sitemap.searchConsole.listed
            ? [
                fact("sc.errors", String(sitemap.searchConsole.errors)),
                fact("sc.warnings", String(sitemap.searchConsole.warnings)),
              ]
            : []),
        ]
      : []),
  ];
});
</script>

<template>
  <AppDetailPage
    :busy="state === 'ready' && request.status.value === 'pending'"
  >
    <RhDetailHeader :crumbs="crumbs" :title="title" :url="selectedSitemap?.url">
      <template v-if="selectedSitemap" #chips>
        <RhChip v-if="isIgnored">
          {{ $t("detail.sitemap.status.ignored") }}
        </RhChip>
        <RhChip v-else :tone="STATUS_TONE[selectedSitemap.status]">
          {{ $t(`detail.sitemap.status.${selectedSitemap.status}`) }}
        </RhChip>
        <RhChip>
          {{
            $t(
              selectedSitemap.isIndex
                ? "detail.sitemap.typeIndex"
                : "detail.sitemap.typeSitemap",
            )
          }}
        </RhChip>
      </template>
      <template v-if="selectedSitemap" #actions>
        <AppCapabilityGate capability="project.write">
          <AppSitemapMenu
            :label="
              $t('detail.sitemap.actions.menu', { url: selectedSitemap.url })
            "
            :ignored="isIgnored"
            :disabled="actions.busy.value"
            @refresh="actions.refresh(sitemapCuid)"
            @ignore="actions.ignore(sitemapCuid)"
            @unignore="actions.unignore(sitemapCuid)"
            @remove="remove"
          />
        </AppCapabilityGate>
      </template>
    </RhDetailHeader>

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="request.refresh()"
    />
    <AppDetailState
      v-else-if="state === 'notfound'"
      kind="notfound"
      :message="$t('detail.sitemap.notFound')"
      :link-to="listPath"
      :link-label="$t('detail.sitemap.backToList')"
    />
    <template v-else>
      <RhDetailKpiStrip :items="kpis" />
      <div :class="DETAIL_SPLIT_CLASS">
        <RhRowList :title="$t('detail.sitemap.factsTitle')">
          <RhFacts :items="facts" />
        </RhRowList>
      </div>
    </template>
  </AppDetailPage>
</template>
