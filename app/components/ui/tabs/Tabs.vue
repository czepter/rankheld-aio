<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { TabsRoot } from "reka-ui";

const props = defineProps<{
  modelValue?: string;
  defaultValue?: string;
  class?: HTMLAttributes["class"];
}>();

const emits = defineEmits<{
  (e: "update:modelValue", payload: string): void;
}>();
</script>

<template>
  <TabsRoot
    :model-value="modelValue"
    :default-value="defaultValue"
    :class="cn('flex flex-col gap-3', props.class)"
    @update:model-value="emits('update:modelValue', String($event))"
  >
    <slot />
  </TabsRoot>
</template>
