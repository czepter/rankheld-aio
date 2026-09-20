<script setup lang="ts">
export type ActionSeverity = "danger" | "warning" | "muted";

export type ActionListItem = {
  key: string;
  severity: ActionSeverity;
  text: string;
  count: number | string;
  to: string;
  actionLabel: string;
};

defineProps<{
  items: readonly ActionListItem[];
  emptyText?: string;
}>();

const severityClasses: Record<ActionSeverity, { dot: string; count: string }> =
  {
    danger: { dot: "bg-destructive", count: "text-destructive" },
    warning: { dot: "bg-warning", count: "text-warning" },
    muted: { dot: "bg-muted-foreground", count: "text-muted-foreground" },
  };
</script>

<template>
  <div v-if="items.length" class="divide-y divide-border">
    <div
      v-for="item in items"
      :key="item.key"
      class="flex items-center gap-3 px-4 py-2.5"
    >
      <span
        class="size-[7px] shrink-0 rounded-full"
        :class="severityClasses[item.severity].dot"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1 text-[13px]">{{ item.text }}</span>
      <span
        class="tabular-nums text-[13px] font-semibold"
        :class="severityClasses[item.severity].count"
        >{{ item.count }}</span
      >
      <NuxtLink
        :to="item.to"
        class="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary transition-colors hover:text-primary/80"
      >
        {{ item.actionLabel }}
        <Icon name="lucide:arrow-up-right" class="size-3" aria-hidden="true" />
      </NuxtLink>
    </div>
  </div>
  <p v-else class="px-4 py-4 text-sm text-muted-foreground">
    {{ emptyText ?? "Nichts zu tun — keine offenen Punkte." }}
  </p>
</template>
