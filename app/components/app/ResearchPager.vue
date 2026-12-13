<script setup lang="ts">
/* "1–14 von 148", numbered pages and "Je Seite". */
import { computed } from "vue";

import { pageNumbers } from "~/utils/research-keywords";

const props = withDefaults(
  defineProps<{
    from: number;
    to: number;
    total: number;
    page: number;
    pages: number;
    pageSize: number;
    pageSizes?: readonly number[];
  }>(),
  { pageSizes: () => [25, 50, 100, 250] },
);
const emit = defineEmits<{
  "update:page": [value: number];
  "update:pageSize": [value: number];
}>();

const { locale } = useI18n();
const count = (value: number) =>
  new Intl.NumberFormat(locale.value).format(value);
const numbers = computed(() => pageNumbers(props.page, props.pages));

const ARROW =
  "grid size-8 cursor-pointer place-items-center rounded-md text-fg-2 hover:bg-raised aria-disabled:cursor-default aria-disabled:opacity-40";
const go = (page: number) => {
  if (page >= 1 && page <= props.pages) emit("update:page", page);
};
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2"
  >
    <p aria-live="polite" class="tabular-nums">
      {{
        $t("research.keywords.pager.range", {
          from: count(from),
          to: count(to),
          total: count(total),
        })
      }}
    </p>
    <div class="flex flex-wrap items-center gap-3">
      <nav
        v-if="pages > 1"
        class="flex items-center gap-1"
        :aria-label="$t('research.keywords.pager.label')"
      >
        <button
          type="button"
          :class="ARROW"
          :aria-label="$t('research.keywords.pager.previous')"
          :aria-disabled="page <= 1"
          @click="go(page - 1)"
        >
          <Icon name="lucide:chevron-left" class="size-4" aria-hidden="true" />
        </button>
        <template v-for="(entry, index) in numbers" :key="index">
          <span v-if="entry === null" class="px-1 text-fg-3">…</span>
          <button
            v-else
            type="button"
            class="h-8 min-w-8 cursor-pointer rounded-md px-2 tabular-nums"
            :class="
              entry === page
                ? 'bg-raised font-medium text-fg'
                : 'hover:bg-raised'
            "
            :aria-current="entry === page ? 'page' : undefined"
            @click="go(entry)"
          >
            {{ entry }}
          </button>
        </template>
        <button
          type="button"
          :class="ARROW"
          :aria-label="$t('research.keywords.pager.next')"
          :aria-disabled="page >= pages"
          @click="go(page + 1)"
        >
          <Icon name="lucide:chevron-right" class="size-4" aria-hidden="true" />
        </button>
      </nav>
      <AppFilterSelect
        :model-value="String(pageSize)"
        :label="$t('research.keywords.pager.perPage')"
        :options="
          pageSizes.map((size) => ({
            value: String(size),
            label: String(size),
          }))
        "
        @update:model-value="
          (value: string) => emit('update:pageSize', Number(value))
        "
      />
    </div>
  </div>
</template>
