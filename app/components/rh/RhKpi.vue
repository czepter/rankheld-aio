<script setup lang="ts">
import { DELTA_TONE_CLASS, type DeltaTone } from "~/utils/rh-delta";

withDefaults(
  defineProps<{
    label: string;
    value: string;
    unit?: string;
    /** The formatted change; no line is drawn without it. */
    change?: string | null;
    tone?: DeltaTone;
  }>(),
  { unit: undefined, change: undefined, tone: "neutral" },
);
</script>

<template>
  <div class="min-w-0">
    <dt class="text-[13.5px] text-fg-2">{{ label }}</dt>
    <dd
      class="mt-1.5 text-[23px] leading-[1.15] font-medium tracking-[-0.01em] text-fg"
    >
      {{ value }}
      <small v-if="unit" class="ml-0.5 text-[15px] font-normal text-fg-2">{{
        unit
      }}</small>
    </dd>
    <!-- Cells are narrow below `xl` and touch has no tooltip, so the line
         wraps there: it often says what the change is measured against. -->
    <dd
      v-if="change"
      class="mt-[3px] text-[13px] break-words xl:truncate"
      :class="DELTA_TONE_CLASS[tone]"
      :title="change"
    >
      {{ change }}
    </dd>
  </div>
</template>
