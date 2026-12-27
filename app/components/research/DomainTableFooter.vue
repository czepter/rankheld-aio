<script setup lang="ts">
/*
 * Footer of a domain research table (RANKH-171): shown range, freshness note,
 * explicit paid "load more" button, and free client-side paging & page size
 * over the loaded rows.
 */
import { computed } from "vue";

import { formatNumber, pageList } from "~/utils/research-ui";
import {
  DOMAIN_PAGE_SIZES,
  type DomainPageSize,
} from "~~/shared/types/domain-research";

const props = defineProps<{
  page: number;
  pageSize: DomainPageSize;
  /** Display pages across the loaded rows. */
  pages: number;
  /** Number of rows shown on the current display page. */
  rows: number;
  /** Total matching rows reported by the provider. */
  total: number;
  /** Deduplicated rows loaded so far. */
  loaded: number;
  /** Rows the next paid "load more" call requests; 0 when no more pages exist. */
  moreSize: number;
  /** "Stand vor 3 Std.", behind the range. */
  note?: string | null;
  /** Disables paid actions while running or blocked. */
  disabled?: boolean;
}>();

const emit = defineEmits<{
  page: [value: number];
  pageSize: [value: DomainPageSize];
  more: [];
}>();

const { t, locale } = useI18n();

const range = computed(() => {
  const from = props.rows > 0 ? (props.page - 1) * props.pageSize + 1 : 0;
  const to = props.rows > 0 ? from + props.rows - 1 : 0;
  return t("research.shared.range", {
    from: formatNumber(from, locale.value),
    to: formatNumber(to, locale.value),
    total: formatNumber(props.total, locale.value),
  });
});

const numbers = computed(() => pageList(props.page, props.pages));

function go(next: number) {
  if (next < 1 || next > props.pages) return;
  if (next !== props.page) emit("page", next);
}

const BUTTON =
  "grid h-[30px] min-w-[30px] cursor-pointer place-items-center rounded-md px-1.5 text-[13px] tabular-nums hover:bg-raised aria-disabled:cursor-default aria-disabled:opacity-40";
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2 max-sm:justify-center max-sm:text-center"
    data-domain-footer
  >
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p aria-live="polite">
        {{ range }}<template v-if="note"> · {{ note }}</template>
      </p>
      <AppCapabilityGate
        v-if="moreSize > 0"
        capability="project.spend"
        :label="
          t('research.domain.sort.loadMore', {
            size: formatNumber(moreSize, locale),
          })
        "
      >
        <button
          type="button"
          class="cursor-pointer font-medium text-blue underline decoration-blue/40 underline-offset-[3px] disabled:cursor-default disabled:opacity-50"
          :disabled="disabled"
          data-load-more
          @click="emit('more')"
        >
          {{
            t("research.domain.sort.loadMore", {
              size: formatNumber(moreSize, locale),
            })
          }}
        </button>
      </AppCapabilityGate>
    </div>

    <div class="flex flex-wrap items-center justify-center gap-3">
      <nav
        v-if="pages > 1"
        class="flex items-center gap-1"
        :aria-label="t('research.shared.pages')"
      >
        <button
          type="button"
          :class="BUTTON"
          :aria-label="t('research.shared.previousPage')"
          :aria-disabled="page <= 1"
          @click="go(page - 1)"
        >
          <Icon name="lucide:chevron-left" class="size-4" aria-hidden="true" />
        </button>
        <template v-for="(number, index) in numbers" :key="index">
          <span v-if="number === null" class="px-1" aria-hidden="true">…</span>
          <button
            v-else
            type="button"
            :class="[BUTTON, number === page ? 'bg-raised text-fg' : '']"
            :aria-current="number === page ? 'page' : undefined"
            @click="go(number)"
          >
            {{ number }}
          </button>
        </template>
        <button
          type="button"
          :class="BUTTON"
          :aria-label="t('research.shared.nextPage')"
          :aria-disabled="page >= pages"
          @click="go(page + 1)"
        >
          <Icon name="lucide:chevron-right" class="size-4" aria-hidden="true" />
        </button>
      </nav>
      <Select
        :model-value="String(pageSize)"
        data-page-size
        @update:model-value="emit('pageSize', Number($event) as DomainPageSize)"
      >
        <SelectTrigger
          size="sm"
          class="gap-2 border-0 bg-raised"
          :aria-label="t('research.shared.perPage')"
        >
          <span class="text-fg-3">{{ t("research.shared.perPage") }}</span>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="size in DOMAIN_PAGE_SIZES"
            :key="size"
            :value="String(size)"
          >
            {{ size }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  </div>
</template>
