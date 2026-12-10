<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { TabsList } from "reka-ui";

const props = defineProps<{ class?: HTMLAttributes["class"] }>();
</script>

<template>
  <TabsList
    :class="
      cn(
        'inline-flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-secondary p-1',
        props.class,
      )
    "
  >
    <slot />
  </TabsList>
</template>
