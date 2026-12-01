<script setup lang="ts">
/* A chip that leads somewhere: "Gruppe <name>". Long names are cut off. */
defineProps<{ to: string; label: string; value: string }>();
</script>

<template>
  <NuxtLink :to="to" class="max-w-full rounded-full hover:underline">
    <RhChip class="max-w-full">
      {{ label }}
      <b class="truncate font-medium text-fg">{{ value }}</b>
    </RhChip>
  </NuxtLink>
</template>
