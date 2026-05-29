<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
});

const route = useRoute();
const projectId = route.params.project as string;
const { project, queries, pages } = useProjectData(projectId);

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}
</script>

<template>
  <div class="p-6">
    <!-- Page header -->
    <div class="mb-6 pb-5 border-b border-border">
      <div class="flex items-center gap-2 text-xs text-muted-foreground mb-1">
        <NuxtLink to="/dashboard" class="hover:text-primary transition-colors"
          >Projects</NuxtLink
        >
        <Icon name="lucide:chevron-right" class="size-3" />
        <span class="text-foreground">{{ project?.domain }}</span>
      </div>
      <h1 class="text-lg font-bold tracking-tight font-mono">
        {{ project?.domain }}
      </h1>
    </div>

    <!-- KPI grid -->
    <div class="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
      <MetricCard
        label="Total Clicks"
        :value="project!.clicks.toLocaleString('de-DE')"
        :change="312"
      />
      <MetricCard
        label="Impressions"
        :value="project!.impressions.toLocaleString('de-DE')"
        :change="4200"
      />
      <MetricCard
        label="Ø Position"
        :value="project!.avgPosition"
        :change="-1.3"
      />
      <MetricCard
        label="CTR"
        :value="project!.avgCtr"
        unit="%"
        :change="0.24"
      />
    </div>

    <!-- Top queries and pages -->
    <div class="grid grid-cols-1 xl:grid-cols-2 gap-6">
      <div class="border border-border rounded-md bg-card overflow-hidden">
        <div
          class="flex items-center justify-between px-5 py-3.5 border-b border-border"
        >
          <h2 class="text-sm font-semibold">Top Queries</h2>
          <NuxtLink
            :to="`/project/${projectId}/queries`"
            class="text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
          >
            View all <Icon name="lucide:arrow-right" class="size-3" />
          </NuxtLink>
        </div>
        <table class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider"
            >
              <th class="text-left px-5 py-2 font-medium">Query</th>
              <th class="text-right px-5 py-2 font-medium">Clicks</th>
              <th class="text-right px-5 py-2 font-medium">Pos.</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="q in queries.slice(0, 8)"
              :key="q.query"
              class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors cursor-pointer"
              @click="
                navigateTo(
                  `/project/${projectId}/keywords/${encodeURIComponent(q.query)}`,
                )
              "
            >
              <td
                class="px-5 py-2.5 text-[13px] font-mono truncate max-w-[200px]"
              >
                {{ q.query }}
              </td>
              <td class="px-5 py-2.5 text-right font-mono text-[13px]">
                {{ q.clicks }}
              </td>
              <td
                class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
              >
                {{ q.position }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="border border-border rounded-md bg-card overflow-hidden">
        <div
          class="flex items-center justify-between px-5 py-3.5 border-b border-border"
        >
          <h2 class="text-sm font-semibold">Top Pages</h2>
          <NuxtLink
            :to="`/project/${projectId}/pages`"
            class="text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
          >
            View all <Icon name="lucide:arrow-right" class="size-3" />
          </NuxtLink>
        </div>
        <table class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider"
            >
              <th class="text-left px-5 py-2 font-medium">Page</th>
              <th class="text-right px-5 py-2 font-medium">Clicks</th>
              <th class="text-right px-5 py-2 font-medium">CTR</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="p in pages.slice(0, 8)"
              :key="p.url"
              class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors cursor-pointer"
              @click="
                navigateTo(
                  `/project/${projectId}/pages/${encodeURIComponent(p.url.replace(/^\//, ''))}`,
                )
              "
            >
              <td
                class="px-5 py-2.5 text-[13px] font-mono truncate max-w-[200px]"
              >
                {{ p.url }}
              </td>
              <td class="px-5 py-2.5 text-right font-mono text-[13px]">
                {{ p.clicks }}
              </td>
              <td
                class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
              >
                {{ p.ctr }}%
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
