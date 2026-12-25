<script setup lang="ts">
import { DELTA_TONE_CLASS, type DeltaTone } from "~~/shared/utils/rh-delta";

const props = withDefaults(
  defineProps<{
    /** Without a target the row is plain text, not a link. */
    to?: string;
    primary: string;
    /** For paths and URLs. */
    mono?: boolean;
    secondary?: string;
    value?: string;
    tone?: DeltaTone;
    /** Below `sm` both lines wrap instead of being cut off. */
    wrap?: boolean;
    /** The second line wraps at every width instead of being cut off, for
       figures that must stay whole. The first line is still cut. */
    wrapSecondary?: boolean;
  }>(),
  {
    to: undefined,
    mono: false,
    secondary: undefined,
    value: undefined,
    tone: undefined,
    wrap: false,
    wrapSecondary: false,
  },
);

const NuxtLink = resolveComponent("NuxtLink");

const valueClass = computed(() =>
  props.tone ? DELTA_TONE_CLASS[props.tone] : "text-fg",
);
</script>

<template>
  <component
    :is="to ? NuxtLink : 'div'"
    :to="to"
    class="group flex items-center gap-4 py-3.5 no-underline"
  >
    <span class="min-w-0 flex-1">
      <span
        class="block text-fg decoration-dash underline-offset-[3px]"
        :class="[
          wrap ? 'break-words sm:truncate' : 'truncate',
          mono ? 'font-mono text-sm' : 'text-[15px]',
          to ? 'group-hover:underline' : '',
        ]"
        :title="primary"
      >
        {{ primary }}
      </span>
      <span
        v-if="secondary"
        class="mt-0.5 block text-[13.5px] text-fg-2"
        :class="
          wrapSecondary
            ? 'break-words'
            : wrap
              ? 'break-words sm:truncate'
              : 'truncate'
        "
      >
        {{ secondary }}
      </span>
    </span>
    <!-- Decoration next to a printed number, so narrow screens drop it. -->
    <span v-if="$slots.meter" class="hidden w-[104px] shrink-0 sm:block">
      <slot name="meter" />
    </span>
    <slot name="chip" />
    <span
      v-if="value"
      class="min-w-16 shrink-0 text-right text-[15px] whitespace-nowrap"
      :class="valueClass"
    >
      {{ value }}
    </span>
  </component>
</template>
