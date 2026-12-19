<script setup lang="ts">
/* Loaded rows are free; all rows and the fix list are loaded, and paid, first. */
import { computed, ref, watch } from "vue";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { formatUnitCount, formatUsdMax } from "~~/shared/utils/money";

const props = defineProps<{
  loadedRows: number;
  total: number | null;
  /** Ceiling of loading all rows, once known. */
  allMaxUsd: number | null;
  busy: boolean;
  disabled: boolean;
  /** Only the top pages have a fix list. */
  fixList?: boolean;
  ownDomain?: boolean;
}>();

const emit = defineEmits<{
  loaded: [];
  all: [];
  fixList: [];
  /** The menu opened: the price of all rows is asked then. */
  open: [];
}>();

const { t, locale } = useI18n();

const open = ref(false);
watch(open, (isOpen) => isOpen && emit("open"));

const count = (value: number) => formatUnitCount(value, locale.value)!;
const ceiling = computed(() => formatUsdMax(props.allMaxUsd, locale.value));
</script>

<template>
  <DropdownMenu v-model:open="open">
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        class="inline-flex h-[34px] cursor-pointer items-center gap-[7px] rounded-md bg-raised px-3 text-[13px] font-medium text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50"
        :disabled="disabled || busy"
      >
        <Icon name="lucide:download" class="size-4" aria-hidden="true" />
        {{ t("research.backlinks.export.button") }}
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-72">
      <DropdownMenuItem
        class="flex-col items-start gap-0.5"
        @select="emit('loaded')"
      >
        <span>{{ t("research.backlinks.export.loaded") }}</span>
        <span class="text-xs text-fg-3">{{
          total === null
            ? t("research.backlinks.export.loadedFree", {
                rows: count(loadedRows),
              })
            : t("research.backlinks.export.loadedOfFree", {
                rows: count(loadedRows),
                total: count(total),
              })
        }}</span>
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="total === null || total > loadedRows"
        class="flex-col items-start gap-0.5"
        @select="emit('all')"
      >
        <span>{{
          total === null
            ? t("research.backlinks.export.allUnknown")
            : t("research.backlinks.export.all", { total: count(total) })
        }}</span>
        <span v-if="ceiling" class="text-xs text-fg-3">{{
          t("research.backlinks.export.atMost", { price: ceiling })
        }}</span>
      </DropdownMenuItem>
      <template v-if="fixList">
        <DropdownMenuSeparator />
        <DropdownMenuItem
          class="flex-col items-start gap-0.5"
          :disabled="!ownDomain"
          @select="emit('fixList')"
        >
          <span>{{ t("research.backlinks.export.fixList") }}</span>
          <span class="text-xs text-fg-3">{{
            t("research.backlinks.export.ownOnly")
          }}</span>
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
