<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { reactiveOmit } from "@vueuse/core";
import {
  DialogClose,
  DialogContent,
  DialogPortal,
  useForwardPropsEmits,
} from "reka-ui";
import DialogOverlay from "./DialogOverlay.vue";

interface DialogContentProps2 extends DialogContentProps {
  class?: HTMLAttributes["class"];
  /** Accessible name of the close button; "Close" in the app's language. */
  closeLabel?: string;
}

defineOptions({
  inheritAttrs: false,
});

const props = defineProps<DialogContentProps2>();
const emits = defineEmits<DialogContentEmits>();

const delegatedProps = reactiveOmit(props, "class", "closeLabel");

const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <DialogPortal>
    <DialogOverlay />
    <DialogContent
      data-slot="dialog-content"
      :class="
        cn(
          'bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-1/2 left-1/2 z-50 grid w-full max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-md border border-border p-4 shadow-lg duration-200',
          props.class,
        )
      "
      v-bind="{ ...$attrs, ...forwarded }"
    >
      <slot />

      <DialogClose
        class="size-4.5 ring-offset-background focus:ring-ring data-[state=open]:bg-secondary absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none"
      >
        <Icon name="lucide:x" class="size-4" />
        <span class="sr-only">{{
          closeLabel ?? $t("detail.common.close")
        }}</span>
      </DialogClose>
    </DialogContent>
  </DialogPortal>
</template>
