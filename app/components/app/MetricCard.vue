<script setup lang="ts">
defineProps<{
  label: string;
  value: string | number;
  change?: string | number;
  tone?: "default" | "success" | "danger" | "warning";
  unit?: string;
}>();

const toneClasses = {
  default: "text-muted-foreground",
  success: "text-success",
  danger: "text-destructive",
  warning: "text-warning",
};

const changeTone = (
  change: string | number | undefined,
  tone: "default" | "success" | "danger" | "warning" = "default",
) => {
  if (tone !== "default") {
    return toneClasses[tone];
  }

  if (typeof change === "number") {
    return change >= 0 ? toneClasses.success : toneClasses.danger;
  }

  return toneClasses.default;
};

const displayChange = (change: string | number) =>
  typeof change === "number" && change >= 0 ? `+${change}` : change;
</script>

<template>
  <div class="flex flex-col gap-2 border border-border bg-card px-4 py-3">
    <p
      class="text-[11px] font-semibold uppercase text-muted-foreground opacity-70"
    >
      {{ label }}
    </p>
    <p class="font-mono text-2xl font-bold tracking-tight text-foreground">
      {{ value
      }}<span
        v-if="unit"
        class="ml-1 text-sm font-normal text-muted-foreground"
        >{{ unit }}</span
      >
    </p>
    <div v-if="change !== undefined" class="text-xs">
      <span :class="changeTone(change, tone)">
        {{ displayChange(change) }}
      </span>
    </div>
  </div>
</template>
