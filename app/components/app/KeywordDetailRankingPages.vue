<script setup lang="ts">
import type { QueryDetailData } from "~/utils/keyword-detail-model";
import type { RhChipTone } from "~/utils/rh-types";
import { targetStatusSummary } from "~/utils/project-keyword-target-pages";
import { normalizePageUrl, projectPagePath } from "~/utils/project-page-paths";
import {
  formatAveragePosition,
  formatCount,
  urlPath,
} from "~~/shared/utils/detail-format";
import { ownSerpResults } from "~/utils/keyword-detail-match";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";

/**
 * "Seiten, die ranken": the Search Console pages of the query with the target
 * page actions, or, without a query, the own URLs on today's SERP.
 */
const props = defineProps<{
  projectId: string;
  projectDomain: string | null;
  filterQueryString: string;
  /** Null without a matching Search Console query. */
  queryDetail: QueryDetailData | null;
  gscQueryId: string;
  canEditTargetPage: boolean;
  snapshot: SerpSnapshot | null;
  /** The tracking's own target page, used where there is no query. */
  trackedTargetUrl: string | null;
  pageOptions: ReadonlyArray<{ id: string; url: string }>;
  /** Cache key of the query list page, refreshed after a target change. */
  queryListDataKey: string;
}>();

const emit = defineEmits<{ changed: [] }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const NuxtLink = resolveComponent("NuxtLink");

const VISIBLE = 3;
const showAll = ref(false);

const pageLink = (id: string | null | undefined, url: string) =>
  id
    ? localePath(
        `${projectPagePath(props.projectId, { id, url })}?${props.filterQueryString}`,
      )
    : undefined;

/* Two or more own URLs on one SERP compete with each other. */
const competingUrls = computed(() => {
  const urls = props.snapshot
    ? ownSerpResults(props.snapshot.items, props.snapshot.ownDomain).map(
        (item) => normalizePageUrl(item.url),
      )
    : [];
  return new Set(urls.length > 1 ? urls : []);
});

const target = computed(
  () => props.queryDetail?.keywordQuery?.targetPage ?? null,
);

const isTargetRankingRow = (page: { id: string; url: string }) => {
  if (!props.queryDetail) {
    return (
      props.trackedTargetUrl !== null &&
      normalizePageUrl(props.trackedTargetUrl) === normalizePageUrl(page.url)
    );
  }
  if (!target.value) return false;
  if (target.value.id && target.value.id === page.id) return true;
  return normalizePageUrl(target.value.url) === normalizePageUrl(page.url);
};

const rows = computed(() => {
  if (props.queryDetail) {
    return props.queryDetail.pages.map((page) => ({
      key: `${page.url}:${page.position}`,
      id: page.id,
      url: page.url,
      facts: [
        page.position === null
          ? null
          : t("detail.keyword.pages.position", {
              position: formatAveragePosition(page.position, locale.value),
            }),
        t(
          "detail.keyword.pages.clicks",
          { clicks: formatCount(page.clicks, locale.value) },
          page.clicks,
        ),
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  }
  if (!props.snapshot) return [];
  const idByUrl = new Map(
    props.pageOptions.map((page) => [normalizePageUrl(page.url), page.id]),
  );
  return ownSerpResults(props.snapshot.items, props.snapshot.ownDomain).map(
    (item) => ({
      key: item.url,
      id: idByUrl.get(normalizePageUrl(item.url)) ?? "",
      url: item.url,
      facts: t("detail.keyword.pages.position", { position: item.rank }),
    }),
  );
});

const visibleRows = computed(() =>
  showAll.value ? rows.value : rows.value.slice(0, VISIBLE),
);

const chipFor = (row: { id: string; url: string }) => {
  if (isTargetRankingRow(row)) {
    return { tone: "blue" as const, text: t("detail.keyword.pages.target") };
  }
  return competingUrls.value.has(normalizePageUrl(row.url))
    ? { tone: "warn" as const, text: t("detail.keyword.pages.competes") }
    : null;
};

const targetPageRanks = computed(() =>
  (props.queryDetail?.pages ?? []).some((page) => isTargetRankingRow(page)),
);
const summary = computed(() =>
  props.queryDetail
    ? targetStatusSummary(
        t,
        props.queryDetail.targetStatus,
        targetPageRanks.value,
      )
    : null,
);
const summaryTone = computed<RhChipTone>(() => {
  const status = props.queryDetail?.targetStatus;
  if (status === "ok") return "ok";
  return status === "mismatch" ? "warn" : "neutral";
});

/* The pages cover every country, whatever the country filter says. */
const ignoresCountry = computed(
  () =>
    props.queryDetail !== null &&
    props.queryDetail.requestedCountry !== "all" &&
    props.queryDetail.pageAttributionCountryScope === "all",
);

const dialogOpen = ref(false);
const saving = ref(false);
const targetError = ref<string | null>(null);
const rowActionPending = ref<string | null>(null);

const targetPath = () =>
  `/api/projects/${encodeURIComponent(props.projectId)}/queries/${encodeURIComponent(props.gscQueryId)}/target-page`;

function openTargetPageDialog() {
  if (!props.canEditTargetPage) return;
  targetError.value = null;
  dialogOpen.value = true;
}

async function afterTargetChange() {
  await refreshNuxtData(props.queryListDataKey);
  emit("changed");
}

async function saveTargetPage(pageId: string) {
  saving.value = true;
  targetError.value = null;
  try {
    await $fetch(`${targetPath()}?${props.filterQueryString}`, {
      method: "PATCH",
      body: { targetPageCuid: pageId },
    });
    await afterTargetChange();
    dialogOpen.value = false;
  } catch {
    targetError.value = t("detail.keyword.target.error");
  } finally {
    saving.value = false;
  }
}

async function removeTargetPage() {
  rowActionPending.value = "__remove__";
  targetError.value = null;
  try {
    await $fetch(targetPath(), { method: "DELETE" });
    await afterTargetChange();
  } catch {
    targetError.value = t("detail.keyword.target.error");
  } finally {
    rowActionPending.value = null;
  }
}

async function setTargetPageFromRankingRow(pageId: string) {
  rowActionPending.value = pageId;
  try {
    await saveTargetPage(pageId);
  } finally {
    rowActionPending.value = null;
  }
}
</script>

<template>
  <div class="min-w-0">
    <RhRowList :title="$t('detail.keyword.pages.title')">
      <template #actions>
        <AppCapabilityGate capability="project.write">
          <button
            v-if="canEditTargetPage"
            type="button"
            class="rh-link cursor-pointer text-[13.5px]"
            @click="openTargetPageDialog"
          >
            {{
              target
                ? $t("detail.keyword.target.change")
                : $t("detail.keyword.target.set")
            }}
          </button>
        </AppCapabilityGate>
      </template>

      <div v-if="summary || ignoresCountry" class="flex flex-wrap gap-2 py-2.5">
        <RhChip
          v-if="summary"
          :tone="summaryTone"
          class="h-auto min-h-6 !whitespace-normal py-0.5"
        >
          {{ summary }}
        </RhChip>
        <template v-if="ignoresCountry">
          <RhChip tone="warn">
            {{ $t("detail.keyword.pages.allCountries") }}
          </RhChip>
          <p class="w-full text-[13px] text-fg-2">
            {{ $t("detail.keyword.pages.allCountriesHint") }}
          </p>
        </template>
      </div>
      <p
        v-if="targetError && !dialogOpen"
        role="alert"
        class="py-2 text-sm text-red"
      >
        {{ targetError }}
      </p>

      <div
        v-for="row in visibleRows"
        :key="row.key"
        class="flex items-center gap-2 py-3"
      >
        <div class="min-w-0 flex-1">
          <component
            :is="pageLink(row.id, row.url) ? NuxtLink : 'p'"
            :to="pageLink(row.id, row.url)"
            class="block truncate font-mono text-[13.5px] text-fg"
            :class="pageLink(row.id, row.url) ? 'hover:underline' : ''"
            :title="row.url"
          >
            {{ urlPath(row.url) }}
          </component>
          <p class="mt-0.5 text-[13.5px] text-fg-2">{{ row.facts }}</p>
        </div>
        <RhChip v-if="chipFor(row)" :tone="chipFor(row)!.tone">
          {{ chipFor(row)!.text }}
        </RhChip>
        <AppCapabilityGate capability="project.write">
          <DropdownMenu v-if="canEditTargetPage && row.id">
            <DropdownMenuTrigger as-child>
              <button
                type="button"
                class="grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-fg-2 hover:bg-raised hover:text-fg"
                :aria-label="
                  $t('detail.keyword.target.rowActions', {
                    url: urlPath(row.url),
                  })
                "
              >
                <Icon
                  name="lucide:ellipsis"
                  class="size-4"
                  aria-hidden="true"
                />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="min-w-44">
              <DropdownMenuItem
                v-if="isTargetRankingRow(row)"
                :disabled="rowActionPending === '__remove__'"
                class="text-red focus:text-red"
                @click="removeTargetPage"
              >
                {{ $t("detail.keyword.target.remove") }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-else
                :disabled="rowActionPending === row.id"
                @click="setTargetPageFromRankingRow(row.id)"
              >
                {{ $t("detail.keyword.target.setFromRow") }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </AppCapabilityGate>
      </div>

      <p v-if="rows.length === 0" class="py-3.5 text-sm text-fg-2">
        {{ $t("detail.keyword.pages.empty") }}
      </p>
    </RhRowList>
    <button
      v-if="rows.length > VISIBLE"
      type="button"
      class="rh-link mt-2 cursor-pointer text-[13.5px]"
      :aria-expanded="showAll"
      @click="showAll = !showAll"
    >
      {{
        showAll
          ? $t("detail.common.showLess")
          : $t("detail.common.showAll", { count: rows.length })
      }}
    </button>

    <AppKeywordDetailTargetDialog
      v-if="canEditTargetPage"
      v-model:open="dialogOpen"
      :project-id="projectId"
      :project-domain="projectDomain"
      :current-target="target"
      :saving="saving"
      :error-message="targetError"
      @select="saveTargetPage"
    />
  </div>
</template>
