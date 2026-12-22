<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { CheckboxIndicator, CheckboxRoot } from "reka-ui";

const props = defineProps<{
  id?: string;
  modelValue?: boolean;
  disabled?: boolean;
  class?: HTMLAttributes["class"];
}>();

const emits = defineEmits<{
  (e: "update:modelValue", payload: boolean): void;
}>();
</script>

<template>
  <CheckboxRoot
    :id="id"
    :model-value="modelValue"
    :disabled="disabled"
    :class="
      cn(
        'peer flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-input shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground',
        props.class,
      )
    "
    @update:model-value="emits('update:modelValue', $event === true)"
  >
    <CheckboxIndicator class="flex items-center justify-center">
      <Icon name="lucide:check" class="size-3" />
    </CheckboxIndicator>
  </CheckboxRoot>
</template>
