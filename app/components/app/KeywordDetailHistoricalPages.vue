<script setup lang="ts">
import type { QueryDetailData } from "~/utils/keyword-detail-model";
import { projectPagePath } from "~/utils/project-page-paths";
import {
  DETAIL_TABLE_CLASS,
  DETAIL_TABLE_SCROLL_CLASS,
  formatAveragePosition,
  formatCount,
  formatIsoDay,
  formatPercentValue,
} from "~~/shared/utils/detail-format";
import { displayUrl } from "~/utils/prototype-format";

const props = defineProps<{
  projectId: string;
  filterQueryString: string;
  pages: QueryDetailData["historicalPages"];
}>();

const { locale } = useI18n();
const localePath = useLocalePath();
const NuxtLink = resolveComponent("NuxtLink");

const link = (page: { id: string; url: string }) =>
  page.id
    ? localePath(
        `${projectPagePath(props.projectId, page)}?${props.filterQueryString}`,
      )
    : null;
</script>

<template>
  <details v-if="pages.length > 0" class="mt-8 min-w-0">
    <summary class="cursor-pointer text-[17px] font-medium text-fg">
      {{ $t("detail.keyword.historical.title") }}
      <span class="ml-1.5 text-[14.5px] font-normal text-fg-2">
        {{ formatCount(pages.length, locale) }}
      </span>
    </summary>
    <div :class="DETAIL_TABLE_SCROLL_CLASS" class="mt-2">
      <table :class="DETAIL_TABLE_CLASS">
        <thead>
          <tr>
            <th>{{ $t("detail.keyword.historical.page") }}</th>
            <th class="text-right">{{ $t("detail.keyword.kpi.clicks") }}</th>
            <th class="text-right">
              {{ $t("detail.keyword.kpi.impressions") }}
            </th>
            <th class="text-right">{{ $t("detail.keyword.kpi.ctr") }}</th>
            <th class="text-right">
              {{ $t("detail.keyword.historical.position") }}
            </th>
            <th class="text-right">
              {{ $t("detail.keyword.historical.lastSeen") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="page in pages" :key="page.url">
            <td class="w-full max-w-0 min-w-[150px]">
              <component
                :is="link(page) ? NuxtLink : 'span'"
                :to="link(page) ?? undefined"
                class="block truncate"
                :class="link(page) ? 'hover:underline' : ''"
                :title="page.url"
              >
                {{ displayUrl(page.url) }}
              </component>
            </td>
            <td class="text-right">{{ formatCount(page.clicks, locale) }}</td>
            <td class="text-right">
              {{ formatCount(page.impressions, locale) }}
            </td>
            <td class="text-right">
              {{ formatPercentValue(page.ctr, locale) }}
            </td>
            <td class="text-right">
              {{ formatAveragePosition(page.position, locale) }}
            </td>
            <td class="text-right">
              {{ page.lastDate ? formatIsoDay(page.lastDate, locale) : "—" }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>
