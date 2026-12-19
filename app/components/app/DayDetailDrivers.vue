<script setup lang="ts">
import {
  groupDriversByPage,
  nextDriverSort,
  sortByDriverKey,
  type DayDriverRow,
  type DriverSort,
  type DriverSortKey,
} from "~/utils/day-detail-model";
import { driverLabel } from "~/utils/query-label";
import { DETAIL_TABLE_CLASS, formatCount } from "~~/shared/utils/detail-format";
import { DELTA_TONE_CLASS, deltaTone } from "~~/shared/utils/rh-delta";
import { displayUrl, formatSignedNumber } from "~/utils/prototype-format";

/* "Treiber an diesem Tag": per query and page, or grouped by page. */
const props = defineProps<{
  rows: DayDriverRow[];
  /** Detail page of a query or page URL; null where there is none. */
  queryLink: (query: string) => string | null;
  pageLink: (url: string) => string | null;
}>();

const { t } = useI18n();
const NuxtLink = resolveComponent("NuxtLink");

const viewMode = ref("split");
const collapsed = ref(new Set<string>());

const toggleGroup = (key: string) => {
  const next = new Set(collapsed.value);
  if (!next.delete(key)) next.add(key);
  collapsed.value = next;
};

const columns: { key: DriverSortKey; label: string }[] = [
  { key: "clicks", label: "detail.metrics.clicks" },
  { key: "clicksDelta7d", label: "detail.day.clicksDelta" },
  { key: "impressions", label: "detail.metrics.impressionsShort" },
  { key: "impressionsDelta7d", label: "detail.day.impressionsDelta" },
];

const withoutPage = (isAnonymized: boolean) =>
  t(isAnonymized ? "detail.day.noQuery" : "detail.day.allPages");

/* Unsorted, the server's order stands. */
const sort = ref<DriverSort | null>(null);
const toggleSort = (key: DriverSortKey) => {
  sort.value = nextDriverSort(sort.value, key);
};
const ariaSort = (key: DriverSortKey) =>
  sort.value?.key !== key
    ? "none"
    : sort.value.dir === "asc"
      ? "ascending"
      : "descending";

const sortedRows = computed(() =>
  sortByDriverKey(
    props.rows.map((row) => ({ ...row, label: driverLabel(t, row) })),
    sort.value,
  ),
);

/* Grouped, the sort orders the pages by their totals and the queries within. */
const groups = computed(() =>
  sortByDriverKey(
    groupDriversByPage(props.rows).map((group) => ({
      ...group,
      label: group.pageUrl
        ? displayUrl(group.pageUrl)
        : withoutPage(group.isAnonymized),
      queries: sortByDriverKey(
        group.queries.map((row) => ({ ...row, label: driverLabel(t, row) })),
        sort.value,
      ),
    })),
    sort.value,
  ),
);

const deltaClass = (value: number) => DELTA_TONE_CLASS[deltaTone(value)];

/* The anonymized row is a bucket, not a query with a page of its own. */
const linkOf = (row: DayDriverRow) =>
  row.isAnonymized ? null : props.queryLink(row.query);
</script>

<template>
  <section class="min-w-0">
    <div class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
      <h2 class="min-w-0 flex-1 text-[17px] font-medium text-fg">
        {{ $t("detail.day.drivers") }}
      </h2>
      <RhMetricSeg
        v-model="viewMode"
        :label="$t('detail.day.view')"
        :options="[
          { key: 'split', label: $t('detail.day.split') },
          { key: 'grouped', label: $t('detail.day.grouped') },
        ]"
      />
    </div>

    <p v-if="rows.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ $t("detail.day.noDrivers") }}
    </p>
    <AppTableScroll v-else :label="$t('detail.day.drivers')">
      <table :class="DETAIL_TABLE_CLASS">
        <thead>
          <tr>
            <th :aria-sort="ariaSort('label')">
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1 hover:text-fg"
                @click="toggleSort('label')"
              >
                {{
                  $t(
                    viewMode === "split"
                      ? "detail.day.queryAndPage"
                      : "detail.day.page",
                  )
                }}
                <Icon
                  v-if="sort?.key === 'label'"
                  :name="
                    sort.dir === 'asc' ? 'lucide:arrow-up' : 'lucide:arrow-down'
                  "
                  class="size-3"
                  aria-hidden="true"
                />
              </button>
            </th>
            <th
              v-for="column in columns"
              :key="column.key"
              class="text-right"
              :aria-sort="ariaSort(column.key)"
            >
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1 hover:text-fg"
                @click="toggleSort(column.key)"
              >
                <Icon
                  v-if="sort?.key === column.key"
                  :name="
                    sort.dir === 'asc' ? 'lucide:arrow-up' : 'lucide:arrow-down'
                  "
                  class="size-3"
                  aria-hidden="true"
                />
                {{ $t(column.label) }}
              </button>
            </th>
          </tr>
        </thead>
        <tbody v-if="viewMode === 'split'">
          <tr
            v-for="row in sortedRows"
            :key="`${row.query}-${row.pageUrl ?? ''}`"
          >
            <td>
              <div
                class="max-w-[160px] min-w-[140px] sm:max-w-[320px] sm:min-w-[160px]"
              >
                <component
                  :is="linkOf(row) ? NuxtLink : 'span'"
                  :to="linkOf(row) ?? undefined"
                  class="block truncate"
                  :class="linkOf(row) ? 'hover:underline' : ''"
                  :title="row.label"
                >
                  {{ row.label }}
                </component>
                <component
                  :is="row.pageUrl && pageLink(row.pageUrl) ? NuxtLink : 'span'"
                  :to="
                    row.pageUrl
                      ? (pageLink(row.pageUrl) ?? undefined)
                      : undefined
                  "
                  class="block truncate text-[12.5px] text-fg-2"
                  :class="
                    row.pageUrl && pageLink(row.pageUrl)
                      ? 'hover:underline'
                      : ''
                  "
                  :title="row.pageUrl ?? undefined"
                >
                  {{
                    row.pageUrl
                      ? displayUrl(row.pageUrl)
                      : withoutPage(row.isAnonymized)
                  }}
                </component>
              </div>
            </td>
            <td class="text-right">{{ formatCount(row.clicks) }}</td>
            <td class="text-right" :class="deltaClass(row.clicksDelta7d)">
              {{ formatSignedNumber(row.clicksDelta7d) }}
            </td>
            <td class="text-right">{{ formatCount(row.impressions) }}</td>
            <td class="text-right" :class="deltaClass(row.impressionsDelta7d)">
              {{ formatSignedNumber(row.impressionsDelta7d) }}
            </td>
          </tr>
        </tbody>
        <template v-else>
          <tbody v-for="group in groups" :key="group.key">
            <tr class="font-medium">
              <td>
                <div
                  class="flex max-w-[160px] min-w-[140px] items-center gap-2 sm:max-w-[320px] sm:min-w-[160px]"
                >
                  <button
                    type="button"
                    class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-fg-2 hover:bg-raised"
                    :aria-expanded="!collapsed.has(group.key)"
                    :aria-label="
                      $t('detail.day.toggleGroup', {
                        page: group.label,
                      })
                    "
                    @click="toggleGroup(group.key)"
                  >
                    <Icon
                      :name="
                        collapsed.has(group.key)
                          ? 'lucide:chevron-right'
                          : 'lucide:chevron-down'
                      "
                      class="size-3.5"
                      aria-hidden="true"
                    />
                  </button>
                  <component
                    :is="
                      group.pageUrl && pageLink(group.pageUrl)
                        ? NuxtLink
                        : 'span'
                    "
                    :to="
                      group.pageUrl
                        ? (pageLink(group.pageUrl) ?? undefined)
                        : undefined
                    "
                    class="block truncate"
                    :title="group.pageUrl ?? undefined"
                  >
                    {{ group.label }}
                  </component>
                </div>
              </td>
              <td class="text-right">{{ formatCount(group.clicks) }}</td>
              <td class="text-right" :class="deltaClass(group.clicksDelta7d)">
                {{ formatSignedNumber(group.clicksDelta7d) }}
              </td>
              <td class="text-right">{{ formatCount(group.impressions) }}</td>
              <td
                class="text-right"
                :class="deltaClass(group.impressionsDelta7d)"
              >
                {{ formatSignedNumber(group.impressionsDelta7d) }}
              </td>
            </tr>
            <tr
              v-for="row in group.queries"
              v-show="!collapsed.has(group.key)"
              :key="row.query"
            >
              <td>
                <component
                  :is="linkOf(row) ? NuxtLink : 'span'"
                  :to="linkOf(row) ?? undefined"
                  class="block max-w-[160px] truncate pl-8 sm:max-w-[320px]"
                  :class="linkOf(row) ? 'hover:underline' : ''"
                  :title="row.label"
                >
                  {{ row.label }}
                </component>
              </td>
              <td class="text-right">{{ formatCount(row.clicks) }}</td>
              <td class="text-right" :class="deltaClass(row.clicksDelta7d)">
                {{ formatSignedNumber(row.clicksDelta7d) }}
              </td>
              <td class="text-right">{{ formatCount(row.impressions) }}</td>
              <td
                class="text-right"
                :class="deltaClass(row.impressionsDelta7d)"
              >
                {{ formatSignedNumber(row.impressionsDelta7d) }}
              </td>
            </tr>
          </tbody>
        </template>
      </table>
    </AppTableScroll>
  </section>
</template>
