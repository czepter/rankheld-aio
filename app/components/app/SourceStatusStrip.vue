<script setup lang="ts">
export type SourceStatus = "ok" | "running" | "error" | "unknown";

export type SourceStatusEntry = {
  key: string;
  label: string;
  /** Literal hex of the Bereich. */
  color: string;
  status: SourceStatus;
  meta: string;
  to?: string;
};

defineProps<{ sources: readonly SourceStatusEntry[] }>();

const statusConfig: Record<SourceStatus, { label: string; classes: string }> = {
  ok: {
    label: "Aktuell",
    classes: "text-success bg-[rgba(74,222,128,0.1)]",
  },
  running: {
    label: "Läuft",
    classes: "text-warning bg-[rgba(251,191,36,0.1)]",
  },
  error: {
    label: "Fehler",
    classes: "text-destructive bg-[rgba(248,113,113,0.1)]",
  },
  unknown: {
    label: "Unbekannt",
    classes: "text-muted-foreground bg-secondary",
  },
};
</script>

<template>
  <div
    class="grid gap-px overflow-hidden rounded-md border border-border bg-border"
    :style="{
      gridTemplateColumns: `repeat(${sources.length}, minmax(0, 1fr))`,
    }"
  >
    <component
      :is="source.to ? 'NuxtLink' : 'div'"
      v-for="source in sources"
      :key="source.key"
      :to="source.to"
      class="flex items-center gap-3 bg-card px-4 py-2.5 transition-colors"
      :class="source.to ? 'hover:bg-secondary/60' : ''"
      :style="{ borderTop: `2px solid ${source.color}` }"
    >
      <div class="min-w-0 flex-1">
        <p class="text-xs font-semibold">{{ source.label }}</p>
        <p class="truncate text-[11px] text-muted-foreground">
          {{ source.meta }}
        </p>
      </div>
      <span
        class="inline-flex shrink-0 items-center rounded-sm px-2 py-0.5 text-[11px] font-medium"
        :class="statusConfig[source.status].classes"
      >
        {{ statusConfig[source.status].label }}
      </span>
    </component>
  </div>
</template>
