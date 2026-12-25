<!-- The page's title and the chips under it. -->
<script setup lang="ts">
defineProps<{ title: string }>();
</script>

<template>
  <h1
    class="font-serif text-[26px] leading-[1.15] font-normal tracking-[-0.015em] wrap-anywhere text-fg sm:text-[31px]"
  >
    {{ title }}
  </h1>
  <div class="mt-3.5 mb-5 flex flex-wrap gap-2 sm:mb-7">
    <slot />
  </div>
</template>
