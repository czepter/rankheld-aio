<script setup lang="ts">
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";

/* The rule editor as a drawer on the right. It traps the focus, closes on
   Escape and gives the focus back to the button that opened it. */
const open = defineModel<boolean>("open", { required: true });

useReturnFocus(open);
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      :close-label="$t('detail.rules.close')"
      :aria-describedby="undefined"
      class="w-full max-w-full gap-0 overflow-y-auto border-line bg-overlay px-5 py-[26px] text-fg sm:max-w-[520px] sm:px-7"
    >
      <SheetTitle class="mb-3.5 pr-8 font-serif text-2xl font-normal text-fg">
        {{ $t("detail.rules.editTitle") }}
      </SheetTitle>
      <slot />
    </SheetContent>
  </Sheet>
</template>
