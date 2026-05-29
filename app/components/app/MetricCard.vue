<script setup lang="ts">
defineProps<{
  label: string;
  value: string | number;
  change?: number;
  unit?: string;
}>();
</script>

<template>
  <div class="border border-border rounded-md bg-card p-5 flex flex-col gap-3">
    <p
      class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70"
    >
      {{ label }}
    </p>
    <p class="text-2xl font-bold tracking-tight text-foreground font-mono">
      {{ value
      }}<span
        v-if="unit"
        class="text-sm font-normal text-muted-foreground ml-1"
        >{{ unit }}</span
      >
    </p>
    <div v-if="change !== undefined" class="flex items-center gap-1 text-xs">
      <Icon
        :name="change >= 0 ? 'lucide:trending-up' : 'lucide:trending-down'"
        class="size-3.5"
        :class="change >= 0 ? 'text-success' : 'text-destructive'"
      />
      <span :class="change >= 0 ? 'text-success' : 'text-destructive'">
        {{ change >= 0 ? "+" : "" }}{{ change }}
      </span>
    </div>
  </div>
</template>
