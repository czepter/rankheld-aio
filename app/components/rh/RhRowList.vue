<script setup lang="ts">
const props = defineProps<{
  title: string;
  subtitle?: string;
  linkTo?: string;
  linkLabel?: string;
  /**
   * Puts the subtitle on a line of its own, below title and link: below `sm`,
   * or always for a long one. Without it the subtitle sits between them.
   */
  stacked?: "narrow" | "always";
}>();

const subtitleClass = computed(
  () =>
    ({
      narrow: "max-sm:order-last max-sm:basis-full",
      always: "order-last basis-full",
      none: "",
    })[props.stacked ?? "none"],
);

const linkClass = computed(
  () =>
    ({ narrow: "max-sm:ml-auto", always: "ml-auto", none: "" })[
      props.stacked ?? "none"
    ],
);
</script>

<template>
  <section class="min-w-0">
    <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h2 class="text-[17px] font-medium text-fg">{{ title }}</h2>
      <span
        class="min-w-0 flex-1 text-[14.5px] text-fg-2"
        :class="subtitleClass"
      >
        {{ subtitle }}
      </span>
      <NuxtLink
        v-if="linkTo"
        :to="linkTo"
        class="rh-link text-[14.5px]"
        :class="linkClass"
      >
        {{ linkLabel }}
      </NuxtLink>
      <slot name="actions" />
    </div>
    <div class="divide-y divide-line-soft">
      <slot />
    </div>
  </section>
</template>
