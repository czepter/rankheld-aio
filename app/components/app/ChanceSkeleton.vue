<script setup lang="ts">
/* List and panel while the first answer is on its way. */
</script>

<template>
  <div
    class="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_520px]"
    role="status"
  >
    <span class="sr-only">{{ $t("chances.loading") }}</span>
    <div class="rounded-xl bg-card shadow-card" aria-hidden="true">
      <div
        v-for="index in 6"
        :key="index"
        class="flex items-center gap-4 border-b border-line-soft px-5 py-4 last:border-b-0"
      >
        <span class="h-3.5 flex-1 animate-pulse rounded bg-raised" />
        <span class="h-3.5 w-20 animate-pulse rounded bg-raised" />
        <span class="h-3.5 w-8 animate-pulse rounded bg-raised" />
      </div>
    </div>
    <div
      class="hidden h-80 animate-pulse rounded-xl bg-card shadow-card xl:block"
      aria-hidden="true"
    />
  </div>
</template>
