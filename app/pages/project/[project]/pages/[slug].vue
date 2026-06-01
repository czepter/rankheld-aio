<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const slug = route.params.slug as string;
const decodedSlug = decodeURIComponent(slug);

const { pages, queries } = await useProjectData(projectId);
const candidateUrls = computed(() => {
  if (
    decodedSlug.startsWith("http://") ||
    decodedSlug.startsWith("https://")
  ) {
    return [decodedSlug];
  }

  if (decodedSlug.startsWith("/")) {
    return [decodedSlug];
  }

  return [`/${decodedSlug}`, decodedSlug];
});

const page = computed(
  () => pages.value.find((p) => candidateUrls.value.includes(p.url)) ?? null,
);
const topQueries = computed(() => queries.value.slice(0, 10));
</script>

<template>
  <div class="p-6">
    <!-- Breadcrumb -->
    <div class="flex items-center gap-1.5 text-xs text-muted-foreground mb-4">
      <NuxtLink
        :to="`/project/${projectId}/pages`"
        class="hover:text-primary transition-colors"
        >Pages</NuxtLink
      >
      <Icon name="lucide:chevron-right" class="size-3" />
      <span class="font-mono text-foreground">{{ page?.url }}</span>
    </div>

    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <h1 class="text-lg font-bold tracking-tight font-mono">
        {{ page?.url }}
      </h1>
    </div>

    <!-- KPI cards -->
    <div class="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
      <MetricCard label="Clicks" :value="page?.clicks ?? 0" />
      <MetricCard
        label="Impressions"
        :value="(page?.impressions ?? 0).toLocaleString('de-DE')"
      />
      <MetricCard label="CTR" :value="page?.ctr ?? 0" unit="%" />
      <MetricCard label="Ø Position" :value="page?.position ?? 0" />
    </div>

    <!-- Top queries -->
    <div class="border border-border rounded-md bg-card overflow-hidden">
      <div class="px-5 py-3.5 border-b border-border">
        <h2 class="text-sm font-semibold">Top Queries</h2>
      </div>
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
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="q in topQueries"
            :key="q.query"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px]">{{ q.query }}</td>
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
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
