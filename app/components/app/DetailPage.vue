<script setup lang="ts">
/* The frame of a detail page. While a refetch runs, the old numbers stay and
   the page says that newer ones are on the way. */
defineProps<{ busy?: boolean }>();
</script>

<template>
  <div
    class="min-w-0 px-4 pt-6 pb-14 sm:px-[34px] sm:pt-[30px]"
    :aria-busy="busy"
  >
    <p
      role="status"
      :class="
        busy
          ? 'fixed right-4 bottom-4 z-40 rounded-md border border-overlay-line bg-overlay px-3 py-1.5 text-[13px] text-fg-2 shadow-md'
          : 'sr-only'
      "
    >
      {{ busy ? $t("detail.common.loading") : "" }}
    </p>
    <slot />
  </div>
</template>
