<script setup lang="ts">
import type { ProjectSummary } from "~/composables/useProjectData";

defineProps<{ project: ProjectSummary }>();

const localePath = useLocalePath();
</script>

<template>
  <NuxtLink
    :to="localePath(`/project/${project.id}`)"
    class="block border border-border rounded-md bg-card p-5 hover:border-primary transition-colors group"
  >
    <div class="flex items-start justify-between gap-3 mb-4">
      <div class="flex items-center gap-2">
        <span class="size-2 rounded-full bg-primary shrink-0" />
        <span
          class="text-sm font-semibold text-foreground font-mono group-hover:text-primary transition-colors"
        >
          {{ project.domain }}
        </span>
      </div>
      <Icon
        name="lucide:arrow-up-right"
        class="size-4 text-muted-foreground group-hover:text-primary transition-colors"
      />
    </div>
    <div class="grid grid-cols-2 gap-3">
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          Clicks
        </p>
        <p class="text-lg font-bold tabular-nums">
          {{ project.clicks.toLocaleString("de-DE") }}
        </p>
      </div>
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          Impressions
        </p>
        <p class="text-lg font-bold tabular-nums">
          {{ project.impressions.toLocaleString("de-DE") }}
        </p>
      </div>
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          Ø Position
        </p>
        <p class="text-lg font-bold tabular-nums">{{ project.avgPosition }}</p>
      </div>
      <div>
        <p
          class="text-[11px] text-muted-foreground uppercase tracking-wider mb-1"
        >
          CTR
        </p>
        <p class="text-lg font-bold tabular-nums">{{ project.avgCtr }}%</p>
      </div>
    </div>
  </NuxtLink>
</template>
