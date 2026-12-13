<script setup lang="ts">
/*
 * "Exportieren" for a table with its own export route (research, saved
 * keywords): the same two formats and notices as `RhExportMenu`.
 */
const props = withDefaults(
  defineProps<{
    projectId: string;
    /** The route below the project, e.g. "saved-keywords/export". */
    path: string;
    /** Built at the click, so it carries the current filter and selection. */
    body: () => Record<string, unknown>;
    disabled?: boolean;
    label?: string;
  }>(),
  { disabled: false, label: undefined },
);

const { busy, notice, run } = useTableExport(
  props.projectId,
  () => "",
  () => props.path,
);
</script>

<template>
  <div class="inline-flex flex-col items-start gap-1">
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <RhButton variant="secondary" :disabled="disabled || busy">
          <Icon name="lucide:download" class="size-4" aria-hidden="true" />
          {{ label ?? $t("exports.button") }}
        </RhButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" class="min-w-60">
        <DropdownMenuItem @select="run('csv', body())">
          {{ $t("exports.csv") }}
        </DropdownMenuItem>
        <DropdownMenuItem @select="run('tsv', body())">
          {{ $t("exports.copy") }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <p
      class="max-w-[280px] text-[12.5px]"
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
