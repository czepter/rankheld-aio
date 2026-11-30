<script lang="ts">
export type RhFilterStripItem = {
  key: string;
  label: string;
  value: string;
  /** Set for a toggle; without it the cell is a plain number. */
  pressed?: boolean;
};
</script>

<script setup lang="ts">
/*
 * The compact number strip of a list page, whose cells can be filter toggles.
 * It looks like RhKpiStrip but is no description list, because a `dl` may not
 * hold buttons. Hairlines work the same way: every cell has a left border and
 * the row is pulled out of its clipping box by one border.
 */
defineProps<{ items: RhFilterStripItem[]; label: string }>();

defineEmits<{ toggle: [key: string] }>();
</script>

<template>
  <div class="overflow-hidden rounded-xl bg-card py-1.5 shadow-card">
    <div class="-ml-px flex flex-wrap gap-y-1" role="group" :aria-label="label">
      <component
        :is="item.pressed === undefined ? 'div' : 'button'"
        v-for="item in items"
        :key="item.key"
        :type="item.pressed === undefined ? undefined : 'button'"
        :aria-pressed="item.pressed"
        class="min-w-[116px] flex-1 border-l border-line px-4 py-2 text-left"
        :class="[
          item.pressed === undefined
            ? ''
            : 'cursor-pointer transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
          item.pressed
            ? 'bg-raised shadow-[inset_0_-2px_0_var(--blue)]'
            : item.pressed === false
              ? 'hover:bg-card-2'
              : '',
        ]"
        @click="
          item.pressed === undefined ? undefined : $emit('toggle', item.key)
        "
      >
        <span class="block text-[13px] text-fg-2">{{ item.label }}</span>
        <span class="mt-0.5 block text-lg font-medium text-fg">{{
          item.value
        }}</span>
      </component>
    </div>
  </div>
</template>
