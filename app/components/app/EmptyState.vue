<script setup lang="ts">
withDefaults(
  defineProps<{
    icon?: string;
    title: string;
    description?: string;
  }>(),
  { icon: "lucide:inbox" },
);
</script>

<template>
  <div class="flex flex-col items-center gap-3 px-6 py-12 text-center">
    <Icon
      :name="icon"
      class="size-8 text-muted-foreground"
      aria-hidden="true"
    />
    <div class="space-y-1">
      <p class="text-sm font-medium text-foreground">{{ title }}</p>
      <p v-if="description" class="text-xs text-muted-foreground">
        {{ description }}
      </p>
    </div>
    <slot name="action" />
  </div>
</template>
