<script setup lang="ts">
/* One level as a round medal: filled once reached, a progress ring while it is
   next, a dashed outline after that. */
const props = withDefaults(
  defineProps<{
    label: string;
    kind: "done" | "next" | "later";
    /** Share of the ring, 0 to 100, for the next level. */
    percent?: number;
    size?: number;
  }>(),
  { percent: 0, size: 44 },
);

const CIRCUMFERENCE = 2 * Math.PI * 19;
const fontSize = computed(() =>
  props.label.length <= 3 ? 13 : props.label.length === 4 ? 11.5 : 10,
);
const ring = computed(
  () =>
    `${((CIRCUMFERENCE * Math.min(100, Math.max(0, props.percent))) / 100).toFixed(1)} ${CIRCUMFERENCE.toFixed(1)}`,
);
</script>

<template>
  <svg
    viewBox="0 0 44 44"
    :width="size"
    :height="size"
    class="block shrink-0"
    aria-hidden="true"
    :data-kind="kind"
  >
    <template v-if="kind === 'next'">
      <circle
        cx="22"
        cy="22"
        r="19"
        fill="none"
        class="stroke-track"
        stroke-width="3"
      />
      <circle
        cx="22"
        cy="22"
        r="19"
        fill="none"
        class="stroke-blue"
        stroke-width="3"
        stroke-linecap="round"
        :stroke-dasharray="ring"
        transform="rotate(-90 22 22)"
      />
    </template>
    <circle
      v-else-if="kind === 'done'"
      cx="22"
      cy="22"
      r="20"
      class="fill-amber-bg stroke-amber"
      stroke-width="1.5"
    />
    <circle
      v-else
      cx="22"
      cy="22"
      r="20"
      fill="none"
      class="stroke-dash"
      stroke-width="1.5"
      stroke-dasharray="3 4"
    />
    <text
      x="22"
      :y="(22 + fontSize * 0.36).toFixed(1)"
      text-anchor="middle"
      :font-size="fontSize"
      :font-weight="kind === 'later' ? 500 : 600"
      :class="
        kind === 'done'
          ? 'fill-amber'
          : kind === 'later'
            ? 'fill-fg-3'
            : 'fill-fg'
      "
    >
      {{ label }}
    </text>
  </svg>
</template>
