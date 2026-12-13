<script setup lang="ts">
/* The footer of a research table: range, page numbers, rows per page. */
import { computed } from "vue";

import { formatNumber, pageList } from "~/utils/research-ui";

const props = withDefaults(
  defineProps<{
    page: number;
    pageSize: number;
    total: number;
    pageSizes?: readonly number[];
    /** "Stand vor 3 Std.", behind the range. */
    note?: string | null;
    disabled?: boolean;
  }>(),
  { pageSizes: () => [25, 50, 100, 250] },
);
const emit = defineEmits<{
  "update:page": [value: number];
  "update:pageSize": [value: number];
}>();

const { t, locale } = useI18n();

const pages = computed(() =>
  Math.max(1, Math.ceil(props.total / props.pageSize)),
);
const range = computed(() => {
  const from = props.total ? (props.page - 1) * props.pageSize + 1 : 0;
  const to = Math.min(props.total, props.page * props.pageSize);
  return t("research.shared.range", {
    from: formatNumber(from, locale.value),
    to: formatNumber(to, locale.value),
    total: formatNumber(props.total, locale.value),
  });
});
const numbers = computed(() => pageList(props.page, pages.value));

function go(page: number) {
  if (props.disabled || page < 1 || page > pages.value) return;
  if (page !== props.page) emit("update:page", page);
}

const BUTTON =
  "grid h-[30px] min-w-[30px] cursor-pointer place-items-center rounded-md px-1.5 text-[13px] tabular-nums hover:bg-raised aria-disabled:cursor-default aria-disabled:opacity-40";
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2 max-sm:justify-center max-sm:text-center"
    data-research-pager
  >
    <p aria-live="polite">
      {{ range }}<template v-if="note"> · {{ note }}</template>
    </p>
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
        :disabled="disabled"
        @update:model-value="emit('update:pageSize', Number($event))"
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
            v-for="size in pageSizes"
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
