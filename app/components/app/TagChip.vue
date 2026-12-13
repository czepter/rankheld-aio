<script setup lang="ts">
import { tagDotClass } from "~/utils/tag-colors";

defineProps<{ name: string; color: number }>();
</script>

<template>
  <span
    class="inline-flex h-6 max-w-[180px] items-center gap-1.5 rounded-full bg-raised px-2.5 text-[12.5px] whitespace-nowrap text-fg"
  >
    <span
      class="size-2 shrink-0 rounded-[2px]"
      :class="tagDotClass(color)"
      aria-hidden="true"
    />
    <span class="truncate">{{ name }}</span>
  </span>
</template>
