<!-- A shared page: the mark, whose data it is and from when. No navigation,
     no session and no link into the app. -->
<script setup lang="ts">
defineProps<{ domain?: string; period?: string }>();
</script>

<template>
  <div class="min-h-dvh bg-surface">
    <header
      class="flex min-h-[60px] flex-wrap items-center gap-x-3.5 gap-y-1 bg-shell px-4 py-3 sm:px-8"
    >
      <AppBrandMark />
      <p
        v-if="domain"
        class="flex w-full flex-wrap gap-x-4 text-[13px] text-fg-2 sm:ml-auto sm:w-auto sm:text-sm"
      >
        <span class="font-medium wrap-anywhere text-fg">{{ domain }}</span>
        <span>{{ period }}</span>
      </p>
    </header>
    <main
      class="mx-auto max-w-[1080px] px-4 pt-6 pb-10 sm:px-6 sm:pt-8 sm:pb-14"
    >
      <slot />
    </main>
  </div>
</template>
