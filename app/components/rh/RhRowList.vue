<script setup lang="ts">
defineProps<{
  title: string;
  subtitle?: string;
  linkTo?: string;
  linkLabel?: string;
}>();
</script>

<template>
  <section class="min-w-0">
    <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h2 class="text-[17px] font-medium text-fg">{{ title }}</h2>
      <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">
        {{ subtitle }}
      </span>
      <NuxtLink v-if="linkTo" :to="linkTo" class="rh-link text-[14.5px]">
        {{ linkLabel }}
      </NuxtLink>
      <slot name="actions" />
    </div>
    <div class="divide-y divide-line-soft">
      <slot />
    </div>
  </section>
</template>
