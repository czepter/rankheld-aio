<script setup lang="ts">
const { t } = useI18n();
</script>

<template>
  <div
    class="overflow-hidden rounded-xl bg-card shadow-card"
    aria-busy="true"
    data-table-skeleton
  >
    <div
      v-for="row in 4"
      :key="row"
      class="flex gap-6 border-b border-line-soft px-3.5 py-3.5"
      aria-hidden="true"
    >
      <span class="h-2.5 w-2/5 animate-pulse rounded-full bg-raised" />
      <span
        v-for="cell in 3"
        :key="cell"
        class="hidden h-2.5 flex-1 animate-pulse rounded-full bg-raised sm:block"
      />
    </div>
    <p role="status" class="px-3.5 py-3 text-[13px] text-fg-2">
      {{ t("research.shared.loading") }}
    </p>
  </div>
</template>
