<script setup lang="ts">
/* Props and listeners go straight to the form. */
defineOptions({ inheritAttrs: false });
</script>

<template>
  <div
    class="flex min-h-dvh flex-col items-center justify-center bg-background px-6"
  >
    <div class="w-full max-w-[760px]">
      <AppGscPropertySelectForm v-bind="$attrs" heading-tag="h1" />
    </div>
  </div>
</template>
