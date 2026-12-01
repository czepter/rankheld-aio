<script setup lang="ts">
const colorMode = useColorMode();

/* The choice is explicit from the first click on: it overrides the system
   setting and the colour-mode module persists it. */
const toggle = () => {
  colorMode.preference = colorMode.value === "dark" ? "light" : "dark";
};
</script>

<template>
  <button
    type="button"
    class="grid size-8 shrink-0 place-items-center rounded-md text-fg-2 transition-colors hover:bg-hover hover:text-fg"
    :aria-label="$t('colorMode.toggle')"
    :title="$t('colorMode.toggle')"
    @click="toggle"
  >
    <!-- Picked by CSS from the class on <html>, so the server markup and the
         client agree before the stored choice is known to Vue. -->
    <Icon name="lucide:sun" class="hidden size-4 dark:block" />
    <Icon name="lucide:moon" class="size-4 dark:hidden" />
  </button>
</template>
