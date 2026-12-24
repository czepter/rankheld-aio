<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { addedInPeriod } from "~/utils/added-in-period";
import { DETAIL_TABLE_CLASS } from "~~/shared/utils/detail-format";
import {
  normalizeProjectPerformanceFilters,
  type ProjectPerformanceFilterQuery,
} from "~/utils/project-performance-filters";
import { projectPagePath } from "~/utils/project-page-paths";

/* Every member of a SERP group with its latest measurement. */
const props = defineProps<{
  projectId: string;
  keywords: TrackedKeywordDto[];
  /** The member whose pin is being removed. */
  removing: string | null;
}>();

defineEmits<{ remove: [keywordId: string] }>();

/* The action stays at the right edge however far the table is scrolled. It is
   opaque, over the cells that pass under it, with a hairline of its own: a
   border would stay behind in a table with collapsed borders. */
const PINNED_CLASS =
  "right-0 z-10 !pl-2 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-line sm:!pl-3.5";
/* The table's own header styles are stronger than plain utilities. */
const PINNED_HEAD_CLASS = `!sticky !bg-surface ${PINNED_CLASS}`;
const PINNED_CELL_CLASS = `sticky bg-surface ${PINNED_CLASS}`;

const localePath = useLocalePath();

const keywordPath = (id: string) =>
  localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${encodeURIComponent(id)}`,
  );

const route = useRoute();
const period = computed(() =>
  normalizeProjectPerformanceFilters(
    route.query as ProjectPerformanceFilterQuery,
  ),
);

const rows = computed(() =>
  props.keywords.map((keyword) => ({
    ...keyword,
    isNew: addedInPeriod(keyword.addedOn, period.value),
    to: keywordPath(keyword.id),
    rankingPageTo: keyword.rankingPage
      ? localePath(projectPagePath(props.projectId, keyword.rankingPage))
      : null,
    rankingPageTitle: keyword.rankingPage?.title ?? keyword.rankingTitle,
  })),
);
</script>

<template>
  <AppTableScroll :label="$t('detail.serpGroup.tableTitle')">
    <table :class="DETAIL_TABLE_CLASS">
      <thead>
        <tr>
          <th>{{ $t("serp.keywordsPage.columns.keyword") }}</th>
          <th class="text-right">
            {{ $t("serp.keywordsPage.columns.position") }}
          </th>
          <th class="text-right">{{ $t("detail.metrics.change") }}</th>
          <th class="text-right">
            {{ $t("serp.keywordsPage.columns.volume") }}
          </th>
          <th>{{ $t("serp.keywordsPage.columns.rankingUrl") }}</th>
          <th>{{ $t("serp.keywordsPage.columns.features") }}</th>
          <th :class="PINNED_HEAD_CLASS">
            {{ $t("detail.serpGroup.membership") }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td>
            <span class="flex items-center gap-2">
              <NuxtLink
                :to="row.to"
                class="block max-w-[140px] truncate hover:underline sm:max-w-[240px]"
                :title="row.keyword"
              >
                {{ row.keyword }}
              </NuxtLink>
              <AppNewBadge v-if="row.isNew" />
            </span>
          </td>
          <td class="text-right">
            <AppKeywordRankCell
              v-if="!row.pending && row.positionUnknown"
              :position="row.position"
              :pending="row.pending"
              :position-unknown="row.positionUnknown"
              :checked-depth="row.checkedDepth"
            />
            <template v-else>{{
              row.pending ? "—" : (row.position ?? "—")
            }}</template>
          </td>
          <td class="text-right"><AppRankDeltaCell :change="row.change" /></td>
          <td class="text-right">
            <AppSearchVolumeCell :volume="row.searchVolume" />
          </td>
          <td>
            <div class="w-[220px]">
              <AppRankingPageCell
                :url="row.rankingUrl"
                :title="row.rankingPageTitle"
                :to="row.rankingPageTo"
                :cannibalization-urls="row.cannibalizationUrls"
              />
            </div>
          </td>
          <td>
            <div class="flex w-max max-w-[200px] flex-wrap gap-1">
              <AppSerpFeatureBadge
                v-for="feature in row.features"
                :key="feature"
                :feature="feature"
              />
              <span v-if="row.features.length === 0" class="text-fg-3">—</span>
            </div>
          </td>
          <td :class="PINNED_CELL_CLASS">
            <!-- Only a manual pin can be removed; a rule match would come
                 straight back. -->
            <AppCapabilityGate
              v-if="row.groupIsManual"
              capability="project.write"
            >
              <RhButton
                variant="secondary"
                class="disabled:cursor-default disabled:opacity-50 max-sm:!h-auto max-sm:min-h-[34px] max-sm:w-[112px] max-sm:justify-center max-sm:!px-2 max-sm:py-1 max-sm:text-center max-sm:leading-tight max-sm:!whitespace-normal"
                :disabled="removing === row.id"
                :aria-label="`${$t('serp.groups.detail.removeFromGroup')}: ${row.keyword}`"
                @click="$emit('remove', row.id)"
              >
                {{ $t("serp.groups.detail.removeFromGroup") }}
              </RhButton>
              <template #locked>
                <span class="text-[13px] text-fg-3">
                  {{ $t("detail.group.chips.manual") }}
                </span>
              </template>
            </AppCapabilityGate>
            <span v-else class="text-[13px] text-fg-3">
              {{ $t("serp.groups.detail.ruleBasedLabel") }}
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </AppTableScroll>
</template>
