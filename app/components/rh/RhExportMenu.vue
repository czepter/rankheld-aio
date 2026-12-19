<script setup lang="ts">
import type { TableExportRequest } from "~/composables/useTableExport";
import { formatCount } from "~~/shared/utils/detail-format";

/*
 * Download or copy a table. With rows ticked, the reader chooses between them
 * and everything the filters match.
 */
const props = withDefaults(
  defineProps<{
    projectId: string;
    table: string;
    filters: Record<string, unknown>;
    sort?: TableExportRequest["sort"];
    /** Ids of the ticked rows. */
    selected?: Array<string | number>;
    /** How many rows the filters match, when known. */
    total?: number | null;
    /** The selection is all there is to export, e.g. one check. */
    onlySelected?: boolean;
    label?: string;
  }>(),
  {
    sort: undefined,
    selected: () => [],
    total: null,
    onlySelected: false,
    label: undefined,
  },
);

const { busy, notice, run } = useTableExport(
  props.projectId,
  () => props.table,
);

const { locale } = useI18n();
const scope = ref<"all" | "selected">("all");
watch(
  () => props.selected.length > 0,
  (some) => {
    scope.value = some ? "selected" : "all";
  },
  { immediate: true },
);

const start = (format: "csv" | "tsv") => {
  const selected = props.onlySelected || scope.value === "selected";
  return run(format, {
    scope: selected ? "selected" : "all",
    ids: selected ? props.selected : undefined,
    filters: props.filters,
    sort: props.sort,
  });
};
</script>

<template>
  <div class="inline-flex flex-col items-end gap-1">
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <RhButton variant="secondary" :disabled="busy">
          <Icon name="lucide:download" class="size-4" aria-hidden="true" />
          {{ label ?? $t("exports.button") }}
        </RhButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="min-w-60">
        <template v-if="!onlySelected && selected.length">
          <DropdownMenuRadioGroup v-model="scope">
            <DropdownMenuRadioItem value="selected" @select.prevent>
              {{
                $t("exports.selected", {
                  count: formatCount(selected.length, locale),
                })
              }}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="all" @select.prevent>
              {{
                total === null
                  ? $t("exports.allUncounted")
                  : $t("exports.all", { count: formatCount(total, locale) })
              }}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
        </template>
        <DropdownMenuItem @select="start('csv')">
          {{ $t("exports.csv") }}
        </DropdownMenuItem>
        <DropdownMenuItem @select="start('tsv')">
          {{ $t("exports.copy") }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <p
      class="max-w-[280px] text-right text-[12.5px]"
      :class="[
        notice?.key === 'failed' ? 'text-red' : 'text-fg-2',
        notice ? '' : 'sr-only',
      ]"
      role="status"
    >
      {{ notice ? $t(`exports.notice.${notice.key}`, notice.params) : "" }}
    </p>
  </div>
</template>
