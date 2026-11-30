<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    /** Primary is inverted (light on dark, dark on light). */
    variant?: "primary" | "secondary";
    /** Renders a link instead of a button. */
    to?: string;
    /** A plain anchor the router must not take over, e.g. a download. */
    href?: string;
  }>(),
  { variant: "primary", to: undefined, href: undefined },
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
    :is="to ? NuxtLink : href ? 'a' : 'button'"
    :to="to"
    :href="href"
    :type="to || href ? undefined : 'button'"
    class="inline-flex h-[34px] cursor-pointer items-center gap-[7px] rounded-md px-3.5 text-sm font-medium whitespace-nowrap no-underline transition-colors disabled:cursor-default disabled:opacity-50"
    :class="variantClass"
  >
    <slot />
  </component>
</template>
