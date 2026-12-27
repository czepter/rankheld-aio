<script setup lang="ts">
/* Head of a detail page: crumb trail back to the list, serif title, the URL in
   mono where the thing has one, chips and the page actions. */
defineProps<{
  crumbs: Array<{ label: string; to?: string }>;
  title: string;
  url?: string | null;
  /** A sentence about the thing, below the title. */
  description?: string;
}>();
</script>

<template>
  <header
    class="mb-[30px] flex flex-wrap items-start justify-between gap-x-6 gap-y-4"
  >
    <div class="min-w-0 flex-[1_1_320px]">
      <nav :aria-label="$t('detail.common.crumbs')">
        <ol class="mb-2.5 flex flex-wrap items-center gap-1.5 text-[13px]">
          <li
            v-for="(crumb, index) in crumbs"
            :key="crumb.label"
            class="flex min-w-0 items-center gap-1.5 text-fg-2"
          >
            <Icon
              v-if="index > 0"
              name="lucide:chevron-right"
              class="size-3.5 shrink-0 text-fg-3"
              aria-hidden="true"
            />
            <NuxtLink v-if="crumb.to" :to="crumb.to" class="hover:text-fg">
              {{ crumb.label }}
            </NuxtLink>
            <span v-else>{{ crumb.label }}</span>
          </li>
        </ol>
      </nav>
      <h1
        class="mb-2 font-serif text-[27px] leading-[1.15] font-normal tracking-[-0.015em] break-words text-fg sm:text-[31px]"
      >
        <slot name="lead" />{{ title }}
      </h1>
      <p v-if="description" class="max-w-[720px] text-[15px] text-fg-2">
        {{ description }}
      </p>
      <p
        v-if="url"
        class="-mt-0.5 mb-2 font-mono text-[13px] break-all text-fg-2"
      >
        {{ url }}
      </p>
      <div v-if="$slots.chips" class="mt-3.5 flex flex-wrap gap-2">
        <slot name="chips" />
      </div>
    </div>
    <div
      v-if="$slots.actions"
      class="flex max-w-full flex-wrap items-center gap-2"
    >
      <slot name="actions" />
    </div>
  </header>
</template>
