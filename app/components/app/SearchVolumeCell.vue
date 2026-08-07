<script setup lang="ts">
import { computed } from "vue";
import { formatInt } from "~/utils/prototype-format";

const props = defineProps<{ volume: number | null }>();

const label = computed(() =>
  props.volume === null ? "—" : formatInt(props.volume),
);
</script>

<template>
  <span class="font-mono tabular-nums text-xs text-foreground">{{
    label
  }}</span>
</template>
