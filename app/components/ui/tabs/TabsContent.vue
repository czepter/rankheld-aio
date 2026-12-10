<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { TabsContent } from "reka-ui";

const props = defineProps<{
  value: string;
  class?: HTMLAttributes["class"];
}>();
</script>

<template>
  <TabsContent
    :value="value"
    :class="cn('space-y-3 outline-none', props.class)"
  >
    <slot />
  </TabsContent>
</template>
