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
    /** A neutral line, with or instead of the change. It may wrap. */
    note?: string;
    /** Explains the number, behind a button next to the label. */
    info?: string;
    /** Accessible name of that button. */
    infoLabel?: string;
    /** A smaller number, for a secondary strip. */
    compact?: boolean;
  }>(),
  {
    unit: undefined,
    change: undefined,
    tone: "neutral",
    note: undefined,
    info: undefined,
    infoLabel: undefined,
    compact: false,
  },
);
</script>

<template>
  <div class="min-w-0">
    <dt
      class="text-[13.5px] text-fg-2"
      :class="info ? 'flex items-start gap-1' : ''"
    >
      <span class="min-w-0">{{ label }}</span>
      <Popover v-if="info">
        <PopoverTrigger as-child>
          <button
            type="button"
            class="-my-0.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-fg-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-ring"
            :aria-label="infoLabel ?? `Erklärung zu ${label}`"
          >
            <Icon name="lucide:info" class="size-3.5" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent class="text-[13px] leading-relaxed text-fg-2">
          {{ info }}
        </PopoverContent>
      </Popover>
    </dt>
    <dd
      class="mt-1.5 leading-[1.15] font-medium tracking-[-0.01em] text-fg"
      :class="compact ? 'text-[17px]' : 'text-[23px]'"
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
      data-kpi-change
      :title="change"
    >
      {{ change }}
    </dd>
    <dd v-if="note" class="mt-[3px] text-[13px] text-fg-2">{{ note }}</dd>
    <!-- A sparkline or meter. -->
    <dd v-if="$slots.default">
      <slot />
    </dd>
  </div>
</template>
