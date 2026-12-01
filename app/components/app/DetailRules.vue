<script setup lang="ts">
import type { RuleRow } from "~/utils/rule-rows";

/* The rail section that reads a group's rules back. */
defineProps<{
  rows: RuleRow[];
  /** One sentence on what the rules do from now on. */
  hint?: string;
}>();

defineEmits<{ edit: [] }>();
</script>

<template>
  <div class="min-w-0">
    <RhRowList :title="$t('detail.rules.title')">
      <template #actions>
        <button
          type="button"
          class="rh-link cursor-pointer text-[13.5px]"
          @click="$emit('edit')"
        >
          {{
            rows.length > 0
              ? $t("detail.rules.edit")
              : $t("detail.rules.editTitle")
          }}
        </button>
      </template>

      <p v-if="rows.length === 0" class="py-3.5 text-sm text-fg-2">
        {{ $t("detail.rules.none") }}
      </p>
      <div
        v-for="(row, index) in rows"
        :key="index"
        class="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5 text-sm"
        :style="{ paddingLeft: `${row.depth * 20}px` }"
      >
        <span class="w-[34px] shrink-0 text-[12.5px] text-fg-3">
          {{ row.joiner ? $t(`detail.rules.joiner.${row.joiner}`) : "" }}
        </span>
        <template v-if="row.kind === 'group'">
          <span>
            {{
              row.negated
                ? $t("detail.rules.negatedGroup")
                : $t("detail.rules.group")
            }}
          </span>
        </template>
        <template v-else>
          <span>{{ $t(`detail.rules.field.${row.field}`) }}</span>
          <span>
            {{
              $t(
                row.negated
                  ? `detail.rules.notMode.${row.mode}`
                  : `detail.rules.mode.${row.mode}`,
              )
            }}
          </span>
          <code
            class="max-w-full rounded-[5px] bg-raised px-[7px] py-0.5 font-mono text-[12.5px] break-all text-fg"
            >{{ row.term }}</code
          >
        </template>
      </div>
    </RhRowList>
    <p v-if="hint && rows.length > 0" class="mt-1.5 text-[13px] text-fg-2">
      {{ hint }}
    </p>
  </div>
</template>
