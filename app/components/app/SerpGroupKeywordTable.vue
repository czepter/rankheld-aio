<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import {
  DETAIL_TABLE_CLASS,
  DETAIL_TABLE_SCROLL_CLASS,
} from "~/utils/detail-format";
import { projectPagePath } from "~/utils/project-page-paths";

/* Every member of a SERP group with its latest measurement. */
const props = defineProps<{
  projectId: string;
  keywords: TrackedKeywordDto[];
  /** The member whose pin is being removed. */
  removing: string | null;
}>();

defineEmits<{ remove: [keywordId: string] }>();

const localePath = useLocalePath();

const keywordPath = (id: string) =>
  localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${encodeURIComponent(id)}`,
  );

const rows = computed(() =>
  props.keywords.map((keyword) => ({
    ...keyword,
    to: keywordPath(keyword.id),
    rankingPageTo: keyword.rankingPage
      ? localePath(projectPagePath(props.projectId, keyword.rankingPage))
      : null,
    rankingPageTitle: keyword.rankingPage?.title ?? keyword.rankingTitle,
  })),
);
</script>

<template>
  <div :class="DETAIL_TABLE_SCROLL_CLASS">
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
          <th>{{ $t("serp.keywordsPage.columns.device") }}</th>
          <th>{{ $t("detail.serpGroup.membership") }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td>
            <NuxtLink
              :to="row.to"
              class="block max-w-[240px] truncate hover:underline"
              :title="row.keyword"
            >
              {{ row.keyword }}
            </NuxtLink>
          </td>
          <td class="text-right">
            {{ row.pending ? "—" : (row.position ?? "—") }}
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
          <td>
            {{
              row.device === "mobile"
                ? $t("serp.device.mobile")
                : $t("serp.device.desktop")
            }}
          </td>
          <td>
            <!-- Only a manual pin can be removed; a rule match would come
                 straight back. -->
            <RhButton
              v-if="row.groupIsManual"
              variant="secondary"
              class="disabled:cursor-default disabled:opacity-50"
              :disabled="removing === row.id"
              :aria-label="`${$t('serp.groups.detail.removeFromGroup')}: ${row.keyword}`"
              @click="$emit('remove', row.id)"
            >
              {{ $t("serp.groups.detail.removeFromGroup") }}
            </RhButton>
            <span v-else class="text-[13px] text-fg-3">
              {{ $t("serp.groups.detail.ruleBasedLabel") }}
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
