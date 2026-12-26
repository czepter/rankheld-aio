<script setup lang="ts">
/*
 * What is shown, what it cost, how old it is, and the pages. The pages and
 * their size cut the loaded rows and cost nothing (RANKH-170); more rows come
 * only from "load more", priced first.
 */
import { computed } from "vue";

import { ageOf, pagerItems } from "~/utils/backlinks-view";
import { formatUnitCount, formatUsd } from "~~/shared/utils/money";
import { BACKLINK_TABLE_PAGE_SIZES } from "~~/shared/utils/backlink-table-limits";

const props = defineProps<{
  page: number;
  pageSize: number;
  /** Display pages of the loaded rows. */
  pages: number;
  rows: number;
  total: number | null;
  /** Rows loaded, each once. */
  loaded: number;
  /** Rows the next paid page brings at most; 0 when there is none to load. */
  moreSize: number;
  /** Not every row of the view is loaded. */
  partial: boolean;
  /** "Domains" behind the total, where the total counts domains. */
  unit?: string;
  costUsd: number | null;
  cached: boolean;
  stale: boolean;
  fetchedAt: string;
  /** No paid request is possible now. */
  disabled: boolean;
}>();

const emit = defineEmits<{
  page: [page: number];
  pageSize: [size: number];
  refresh: [];
  more: [];
}>();

const { t, locale } = useI18n();

const count = (value: number) => formatUnitCount(value, locale.value)!;

const range = computed(() => {
  const from = (props.page - 1) * props.pageSize + 1;
  const to = from + props.rows - 1;
  const shown = `${count(from)}–${count(Math.max(to, from))}`;
  if (props.total === null) return shown;
  return [
    t("research.backlinks.table.range", {
      shown,
      total: count(props.total),
    }),
    props.unit,
  ]
    .filter(Boolean)
    .join(" ");
});

/* A reopened or cached page says where it comes from and from when. */
const origin = computed(() => {
  const age = ageOf(props.fetchedAt, new Date(), locale.value);
  if (age.key === "date") {
    return t("research.backlinks.date.loadedOn", { date: age.date });
  }
  if (props.cached) return t("research.backlinks.table.cached");
  const price = formatUsd(props.costUsd, locale.value);
  const loaded =
    age.key === "now"
      ? t("research.backlinks.date.loadedNow")
      : t(
          `research.backlinks.date.loaded${age.key === "minutes" ? "Minutes" : "Hours"}`,
          { count: age.count },
        );
  return price ? `${price} · ${loaded}` : loaded;
});

const partialText = computed(() =>
  props.total === null
    ? t("research.backlinks.table.partialUnknown")
    : t("research.backlinks.table.partial", {
        loaded: count(props.loaded),
        total: count(props.total),
      }),
);

const size = computed({
  get: () => String(props.pageSize),
  set: (value: string) => emit("pageSize", Number(value)),
});

const STEP =
  "inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-md px-2 text-[13px] text-fg-2 tabular-nums hover:bg-raised disabled:cursor-default disabled:opacity-40";
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line px-5 py-3"
  >
    <p class="text-[13px] text-fg-2">
      {{ range }}
      <span class="ml-1 text-fg-3">{{ origin }}</span>
      <button
        v-if="stale"
        type="button"
        class="rh-link ml-1.5 cursor-pointer"
        :disabled="disabled"
        @click="emit('refresh')"
      >
        {{ t("research.backlinks.head.refetch") }}
      </button>
    </p>
    <p
      v-if="partial"
      class="flex flex-wrap items-center gap-x-2 text-[13px] text-fg-2"
    >
      {{ partialText }}
      <button
        v-if="moreSize > 0"
        type="button"
        class="rh-link cursor-pointer"
        :disabled="disabled"
        @click="emit('more')"
      >
        {{ t("research.backlinks.table.loadMore", { size: count(moreSize) }) }}
      </button>
    </p>
    <nav
      class="ml-auto flex items-center gap-1"
      :aria-label="t('research.backlinks.table.pager')"
    >
      <button
        type="button"
        :class="STEP"
        :disabled="page <= 1"
        :aria-label="t('common.previous')"
        @click="emit('page', page - 1)"
      >
        <Icon name="lucide:chevron-left" class="size-4" aria-hidden="true" />
      </button>
      <template v-for="(item, index) in pagerItems(page, pages)" :key="index">
        <span v-if="item === null" class="px-1 text-fg-3">…</span>
        <button
          v-else
          type="button"
          :class="[STEP, item === page ? 'bg-raised font-medium text-fg' : '']"
          :aria-current="item === page ? 'page' : undefined"
          @click="item !== page && emit('page', item)"
        >
          {{ item }}
        </button>
      </template>
      <button
        type="button"
        :class="STEP"
        :disabled="page >= pages"
        :aria-label="t('common.next')"
        @click="emit('page', page + 1)"
      >
        <Icon name="lucide:chevron-right" class="size-4" aria-hidden="true" />
      </button>
    </nav>
    <Select v-model="size">
      <SelectTrigger
        :aria-label="t('research.backlinks.table.perPage')"
        class="h-8 gap-2 rounded-md border-0 bg-raised px-3 text-[13px] text-fg shadow-none focus-visible:ring-0 dark:bg-raised dark:hover:bg-raised"
      >
        <span class="text-fg-3">{{
          t("research.backlinks.table.perPage")
        }}</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem
          v-for="value in BACKLINK_TABLE_PAGE_SIZES"
          :key="value"
          :value="String(value)"
        >
          {{ value }}
        </SelectItem>
      </SelectContent>
    </Select>
  </div>
</template>
