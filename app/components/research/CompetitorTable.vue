<script setup lang="ts">
/* The domains that rank for the same keywords. */
import { computed } from "vue";

import { formatNumber } from "~/utils/research-ui";
import type { DiscoveredDomain } from "~~/shared/types/competitor-research";

const props = defineProps<{
  rows: DiscoveredDomain[];
  keywordCount: number;
  sort: { key: string; dir: "asc" | "desc" };
  selected: string[];
  boardHref: string;
  /** Domain being added or declined: its buttons wait. */
  busy?: string | null;
}>();
const emit = defineEmits<{
  sort: [column: string];
  toggle: [domain: string];
  add: [domain: string];
  decline: [domain: string];
}>();

const { t, locale } = useI18n();

const number = (value: number | null, digits = 0) =>
  formatNumber(value, locale.value, digits);
/* The provider gives a share of 1. */
const percent = (value: number | null) =>
  value === null ? "" : `${number(value * 100, 1)} %`;
const share = (value: number | null) =>
  props.keywordCount && value
    ? Math.min(100, (value / props.keywordCount) * 100)
    : 0;
const shared = (value: number | null) =>
  value === null
    ? ""
    : t("research.competitors.sharedOf", {
        count: value,
        total: props.keywordCount,
      });

const isNew = (row: DiscoveredDomain) => row.status === "new";
const picked = (domain: string) => props.selected.includes(domain);
const columns = computed(() => [
  { key: "avgPosition", label: t("research.competitors.columns.avgPosition") },
  { key: "traffic", label: t("research.competitors.columns.traffic") },
  { key: "visibility", label: t("research.competitors.columns.visibility") },
]);

const ADD =
  "inline-flex h-[30px] cursor-pointer items-center rounded-md bg-raised px-[11px] text-[13px] font-medium whitespace-nowrap text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50";
const LINK =
  "cursor-pointer text-[13px] whitespace-nowrap text-blue underline decoration-blue/40 underline-offset-[3px]";
</script>

<template>
  <div class="overflow-x-auto">
    <table class="w-full text-sm" data-competitor-table>
      <thead class="border-b border-line text-[13px] text-fg-2 max-sm:hidden">
        <tr>
          <th scope="col" class="w-10 py-3 pl-3.5">
            <span class="sr-only">{{ t("research.shared.selectColumn") }}</span>
          </th>
          <th scope="col" class="px-3.5 py-3 text-left font-normal">
            {{ t("research.competitors.columns.domain") }}
          </th>
          <ResearchSortHeader
            :label="t('research.competitors.columns.shared')"
            column="shared"
            :sort="sort"
            @sort="emit('sort', 'shared')"
          />
          <ResearchSortHeader
            v-for="column in columns"
            :key="column.key"
            :label="column.label"
            :column="column.key"
            :sort="sort"
            right
            @sort="emit('sort', column.key)"
          />
          <th scope="col">
            <span class="sr-only">{{
              t("research.competitors.columns.actions")
            }}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.domain"
          class="border-b border-line-soft last:border-b-0 max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:py-2"
          :class="picked(row.domain) ? 'bg-card-2' : ''"
          :data-domain="row.domain"
        >
          <td class="w-10 py-3 pl-3.5">
            <AppCapabilityGate capability="project.write"
              ><input
                v-if="isNew(row)"
                type="checkbox"
                class="size-4 cursor-pointer align-middle accent-blue"
                :checked="picked(row.domain)"
                :aria-label="
                  t('research.shared.selectRow', { name: row.domain })
                "
                @change="emit('toggle', row.domain)"
            /></AppCapabilityGate>
          </td>
          <td class="px-3.5 py-3 text-fg max-sm:flex-1 max-sm:py-1">
            {{ row.domain }}
            <span
              v-if="row.status === 'own'"
              class="ml-2 rounded-full bg-raised px-2 py-px text-[11.5px] text-fg-3"
              >{{ t("research.shared.you") }}</span
            >
          </td>
          <td
            class="px-3.5 py-3 max-sm:basis-full max-sm:py-1 max-sm:pl-[54px]"
          >
            <span class="flex items-center gap-2.5">
              <span class="block w-[88px]" aria-hidden="true">
                <span
                  v-if="share(row.sharedKeywords)"
                  class="block h-1.5 rounded-r-full bg-blue"
                  :style="{ width: `${share(row.sharedKeywords)}%` }"
                />
              </span>
              <span class="whitespace-nowrap tabular-nums">{{
                shared(row.sharedKeywords)
              }}</span>
            </span>
          </td>
          <td class="px-3.5 py-3 text-right tabular-nums max-sm:hidden">
            {{ number(row.avgPosition, 1) }}
          </td>
          <td class="px-3.5 py-3 text-right tabular-nums max-sm:hidden">
            {{ number(row.estimatedTraffic) }}
          </td>
          <td
            class="px-3.5 py-3 text-right whitespace-nowrap tabular-nums max-sm:hidden"
          >
            {{ percent(row.providerVisibility) }}
          </td>
          <td class="px-3.5 py-2 max-sm:basis-full max-sm:pl-[54px]">
            <span
              class="flex items-center justify-end gap-3.5 max-sm:justify-start"
            >
              <template v-if="row.status === 'new'">
                <AppCapabilityGate capability="project.write"
                  ><button
                    type="button"
                    :class="ADD"
                    :disabled="busy === row.domain"
                    data-add
                    @click="emit('add', row.domain)"
                  >
                    {{ t("research.competitors.addToBoard") }}
                  </button></AppCapabilityGate
                >
                <AppCapabilityGate capability="project.write"
                  ><button
                    type="button"
                    :class="LINK"
                    :disabled="busy === row.domain"
                    data-decline
                    @click="emit('decline', row.domain)"
                  >
                    {{ t("research.competitors.decline") }}
                  </button></AppCapabilityGate
                >
              </template>
              <NuxtLink
                v-else-if="row.status === 'tracked'"
                :to="boardHref"
                :class="LINK"
              >
                {{ t("research.shared.alreadyCompetitor") }}
              </NuxtLink>
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
