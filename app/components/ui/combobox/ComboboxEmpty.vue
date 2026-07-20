<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { ComboboxEmpty } from "reka-ui";

const props = defineProps<{ class?: HTMLAttributes["class"] }>();
</script>

<template>
  <ComboboxEmpty
    data-slot="combobox-empty"
    :class="cn('py-3 text-center text-sm text-muted-foreground', props.class)"
  >
    <slot />
  </ComboboxEmpty>
</template>
