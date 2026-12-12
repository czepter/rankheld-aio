<script setup lang="ts">
import type { SerpBlockSummary } from "~~/shared/types/serp-blocks";
import type { SerpBlock } from "~~/shared/utils/serp-blocks";

/* One row per SERP block: how many keywords show it and on how many of those
   the project is in it. */
defineProps<{
  blocks: SerpBlockSummary[];
  /** The keyword matrix, narrowed to one block. */
  blockPath: (block: SerpBlock) => string;
}>();

const known = (row: SerpBlockSummary) => row.shown - row.unknown;
const share = (row: SerpBlockSummary) =>
  known(row) > 0 ? Math.round((row.own / known(row)) * 100) : null;

const signed = (value: number) => (value > 0 ? `+${value}` : String(value));
const deltaClass = (value: number | null) =>
  value === null || value === 0
    ? "text-fg-3"
    : value > 0
      ? "text-green"
      : "text-red";
</script>

<template>
  <div class="overflow-x-auto rounded-xl bg-card px-2 py-1 shadow-card">
    <table class="rh-table w-full min-w-[46rem]" data-serp-blocks>
      <thead>
        <tr>
          <th>{{ $t("serpBlocks.columns.block") }}</th>
          <th class="text-right">{{ $t("serpBlocks.columns.shown") }}</th>
          <th class="text-right">{{ $t("serpBlocks.columns.own") }}</th>
          <th>{{ $t("serpBlocks.columns.share") }}</th>
          <th class="text-right">{{ $t("serpBlocks.columns.change") }}</th>
          <th class="w-28">{{ $t("serpBlocks.columns.trend") }}</th>
          <th>{{ $t("serpBlocks.columns.top") }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in blocks" :key="row.block" :data-block="row.block">
          <td>
            <NuxtLink :to="blockPath(row.block)" class="rh-link">
              {{ $t(`serpBlocks.name.${row.block}`) }}
            </NuxtLink>
          </td>
          <td class="text-right tabular-nums">{{ row.shown }}</td>
          <td class="text-right tabular-nums">
            {{ known(row) > 0 ? row.own : "–" }}
            <span v-if="row.unknown > 0" class="block text-[12px] text-fg-3">
              {{ $t("serpBlocks.unrecorded", { count: row.unknown }) }}
            </span>
          </td>
          <td class="whitespace-nowrap">
            <template v-if="share(row) !== null">
              <span
                class="mr-2 inline-block h-1.5 w-28 overflow-hidden rounded-full bg-raised align-middle"
                aria-hidden="true"
              >
                <span
                  class="block h-full rounded-full bg-blue"
                  :style="{ width: `${share(row)}%` }"
                />
              </span>
              <span class="text-fg-2 tabular-nums">{{ share(row) }} %</span>
            </template>
            <span v-else class="text-fg-3">–</span>
          </td>
          <td class="text-right tabular-nums" :class="deltaClass(row.delta)">
            {{ row.delta === null ? "–" : signed(row.delta) }}
          </td>
          <td>
            <RhSparkline :values="row.trend" compact class="!mt-0 !w-24" />
          </td>
          <td class="text-fg-2">
            {{
              row.top
                ? $t("serpBlocks.top", {
                    name: row.top.label,
                    count: row.top.keywords,
                  })
                : "–"
            }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
