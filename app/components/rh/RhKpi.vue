<script setup lang="ts">
import { kpiPickClass } from "~/utils/kpi-select";
import { DELTA_TONE_CLASS, type DeltaTone } from "~~/shared/utils/rh-delta";

const props = withDefaults(
  defineProps<{
    label: string;
    value: string;
    unit?: string;
    /** The formatted change; no line is drawn without it. */
    change?: string | null;
    tone?: DeltaTone;
    /** Keeps the height of the change line when there is none, so notes line up. */
    reserveChange?: boolean;
    /** A neutral line, with or instead of the change. It may wrap. */
    note?: string;
    /** Explains the number, behind a button next to the label. */
    info?: string;
    /** Accessible name of that button. */
    infoLabel?: string;
    /** A smaller number, for a secondary strip. */
    compact?: boolean;
    /** Colours the number (a text colour class); plain text colour without. */
    valueClass?: string;
    /** The tile picks something (the chart's metric) when clicked. */
    selectable?: boolean;
    /** Marks the picked tile. */
    selected?: boolean;
    /** Accessible name of the pick button. */
    selectLabel?: string;
  }>(),
  {
    unit: undefined,
    change: undefined,
    tone: "neutral",
    reserveChange: false,
    note: undefined,
    info: undefined,
    infoLabel: undefined,
    compact: false,
    valueClass: undefined,
    selectable: false,
    selected: false,
    selectLabel: undefined,
  },
);

defineEmits<{ select: [] }>();

const { t } = useI18n();
</script>

<template>
  <!-- A column, so the chart line can drop to the foot of a cell that its row
       made taller: a meter then sits on the baseline of a neighbour's sparkline. -->
  <div
    class="flex min-w-0 flex-col"
    :class="kpiPickClass(props.selectable)"
    :data-selected="selectable ? selected : undefined"
  >
    <dt
      class="text-[13.5px]"
      :class="[
        info ? 'flex items-start gap-1' : '',
        selectable && selected ? 'text-fg' : 'text-fg-2',
      ]"
    >
      <RhKpiPick
        v-if="selectable"
        :label="label"
        :pressed="selected"
        :name="selectLabel ?? label"
        @select="$emit('select')"
      />
      <span v-else class="min-w-0">{{ label }}</span>
      <Popover v-if="info">
        <PopoverTrigger as-child>
          <button
            type="button"
            class="relative z-10 -my-0.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-fg-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-ring"
            :aria-label="infoLabel ?? t('common.about', { label })"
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
      class="mt-1.5 leading-[1.15] font-medium tracking-[-0.01em]"
      :class="[
        compact ? 'text-[17px]' : 'text-[23px]',
        valueClass ?? 'text-fg',
      ]"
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
    <dd
      v-else-if="reserveChange"
      class="mt-[3px] min-h-[19px]"
      aria-hidden="true"
    />
    <dd v-if="note || $slots.note" class="mt-[3px] text-[13px] text-fg-2">
      <slot name="note">{{ note }}</slot>
    </dd>
    <!-- A sparkline or meter, at the foot of the cell. -->
    <dd v-if="$slots.default" class="mt-auto">
      <slot />
    </dd>
  </div>
</template>
