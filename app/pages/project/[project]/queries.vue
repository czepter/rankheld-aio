<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { queries } = await useProjectData(projectId);

const search = ref("");

const filtered = computed(() =>
  search.value
    ? queries.value.filter((q) =>
        q.query.toLowerCase().includes(search.value.toLowerCase()),
      )
    : queries.value,
);
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight">Queries</h1>
      <div class="relative">
        <Icon
          name="lucide:search"
          class="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground"
        />
        <input
          v-model="search"
          type="text"
          placeholder="Filter queries…"
          class="pl-8 pr-3 py-1.5 text-sm bg-secondary border border-border rounded-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary w-60"
        />
      </div>
    </div>

    <div class="border border-border rounded-md bg-card overflow-hidden">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">Query</th>
            <th class="text-right px-5 py-3 font-medium">Clicks</th>
            <th class="text-right px-5 py-3 font-medium">Impressions</th>
            <th class="text-right px-5 py-3 font-medium">CTR</th>
            <th class="text-right px-5 py-3 font-medium">Position</th>
            <th class="text-right px-5 py-3 font-medium">Change</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="q in filtered"
            :key="q.query"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors cursor-pointer"
            @click="
              navigateTo(
                `/project/${projectId}/keywords/${encodeURIComponent(q.query)}`,
              )
            "
          >
            <td class="px-5 py-2.5 font-mono text-[13px] max-w-xs">
              {{ q.query }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.clicks }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
            >
              {{ q.impressions.toLocaleString("de-DE") }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.ctr }}%
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ q.position }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px]"
              :class="q.change >= 0 ? 'text-success' : 'text-destructive'"
            >
              {{ q.change >= 0 ? "+" : "" }}{{ q.change }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
