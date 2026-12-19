<script setup lang="ts">
import {
  COLUMN_BAR_CLASS,
  type ColumnColor,
} from "~~/shared/utils/page-comparison-columns";

defineProps<{ color: ColumnColor }>();
</script>

<template>
  <span
    class="inline-block size-[9px] shrink-0 rounded-[2px]"
    :class="COLUMN_BAR_CLASS[color]"
    aria-hidden="true"
  />
</template>
