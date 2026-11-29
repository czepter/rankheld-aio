<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    /** Primary is inverted (light on dark, dark on light). */
    variant?: "primary" | "secondary";
    /** Renders a link instead of a button. */
    to?: string;
  }>(),
  { variant: "primary", to: undefined },
);

const NuxtLink = resolveComponent("NuxtLink");

const variantClass = computed(() =>
  props.variant === "primary"
    ? "bg-fg text-on-fg hover:bg-fg/90"
    : "bg-raised text-fg hover:bg-btn-hover",
);
</script>

<template>
  <component
    :is="to ? NuxtLink : 'button'"
    :to="to"
    :type="to ? undefined : 'button'"
    class="inline-flex h-[34px] cursor-pointer items-center gap-[7px] rounded-md px-3.5 text-sm font-medium whitespace-nowrap no-underline transition-colors"
    :class="variantClass"
  >
    <slot />
  </component>
</template>
