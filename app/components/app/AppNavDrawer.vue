<script setup lang="ts">
import { useMediaQuery } from "@vueuse/core";

/* The navigation below `md`, where the shell has no sidebar column: a button in
   the header opens the same AppSidebar as an overlay. The sheet traps focus,
   closes on Escape and outside clicks, and hands focus back to the button. */
const open = ref(false);
const close = () => {
  open.value = false;
};

const route = useRoute();
watch(() => route.fullPath, close);

/* Tailwind's `md`: from there up the sidebar is a column of the shell again. */
const wide = useMediaQuery("(min-width: 48rem)");
watch(wide, (isWide) => {
  if (isWide) close();
});
</script>

<template>
  <Sheet v-model:open="open">
    <SheetTrigger as-child>
      <button
        type="button"
        class="grid size-8 shrink-0 place-items-center rounded-md text-fg-2 transition-colors hover:bg-hover hover:text-fg md:hidden"
        :aria-label="$t('shell.openNav')"
      >
        <Icon name="lucide:menu" class="size-5" aria-hidden="true" />
      </button>
    </SheetTrigger>

    <!-- There is nothing to describe beyond the title. -->
    <SheetContent
      side="left"
      class="w-[272px] max-w-[85vw] gap-0 border-line bg-shell"
      :aria-describedby="undefined"
    >
      <SheetTitle class="sr-only">{{ $t("shell.navTitle") }}</SheetTitle>
      <!-- A row of its own for the sheet's close button. -->
      <div class="h-12 shrink-0" />
      <!-- A link to the page already shown changes no route, so the links
           report themselves as well. -->
      <AppSidebar class="min-h-0 flex-1" @navigate="close" />
    </SheetContent>
  </Sheet>
</template>
