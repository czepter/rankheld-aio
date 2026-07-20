<script setup lang="ts">
import type { ComboboxAnchorProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { ComboboxAnchor } from "reka-ui";

const props = defineProps<
  ComboboxAnchorProps & { class?: HTMLAttributes["class"] }
>();
</script>

<template>
  <ComboboxAnchor
    data-slot="combobox-anchor"
    v-bind="props"
    :class="cn('flex w-full items-center', props.class)"
  >
    <slot />
  </ComboboxAnchor>
</template>
