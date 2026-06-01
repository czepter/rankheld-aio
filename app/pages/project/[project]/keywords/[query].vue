<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const queryParam = decodeURIComponent(route.params.query as string);

const { queries, pages } = await useProjectData(projectId);
const keyword = computed(
  () => queries.value.find((q) => q.query === queryParam) ?? null,
);
</script>

<template>
  <div class="p-6">
    <!-- Breadcrumb -->
    <div class="flex items-center gap-1.5 text-xs text-muted-foreground mb-4">
      <NuxtLink
        :to="`/project/${projectId}/queries`"
        class="hover:text-primary transition-colors"
        >Queries</NuxtLink
      >
      <Icon name="lucide:chevron-right" class="size-3" />
      <span class="font-mono text-foreground">{{ keyword?.query }}</span>
    </div>

    <div class="flex items-center gap-3 mb-6 pb-5 border-b border-border">
      <h1 class="text-lg font-bold tracking-tight font-mono">
        "{{ keyword?.query }}"
      </h1>
      <span
        v-if="keyword && keyword.change !== 0"
        :class="[
          'text-xs font-medium px-2 py-0.5 rounded-sm border',
          keyword.change >= 0
            ? 'text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]'
            : 'text-destructive bg-[rgba(248,113,113,0.1)] border-[rgba(248,113,113,0.25)]',
        ]"
      >
        {{ keyword.change >= 0 ? "+" : "" }}{{ keyword.change }} pos.
      </span>
    </div>

    <!-- KPI cards -->
    <div class="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-8">
      <MetricCard
        label="Clicks"
        :value="keyword?.clicks ?? 0"
        :change="(keyword?.change ?? 0) > 0 ? 12 : -5"
      />
      <MetricCard
        label="Impressions"
        :value="(keyword?.impressions ?? 0).toLocaleString('de-DE')"
      />
      <MetricCard label="CTR" :value="keyword?.ctr ?? 0" unit="%" />
      <MetricCard
        label="Ø Position"
        :value="keyword?.position ?? 0"
        :change="keyword?.change ?? 0"
      />
    </div>

    <!-- Top pages ranking for this keyword -->
    <div class="border border-border rounded-md bg-card overflow-hidden">
      <div class="px-5 py-3.5 border-b border-border">
        <h2 class="text-sm font-semibold">Top Pages</h2>
      </div>
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">Page</th>
            <th class="text-right px-5 py-3 font-medium">Clicks</th>
            <th class="text-right px-5 py-3 font-medium">Impressions</th>
            <th class="text-right px-5 py-3 font-medium">CTR</th>
            <th class="text-right px-5 py-3 font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="p in pages.slice(0, 8)"
            :key="p.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px] text-primary/80">
              {{ p.url }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.clicks }}
            </td>
            <td
              class="px-5 py-2.5 text-right font-mono text-[13px] text-muted-foreground"
            >
              {{ p.impressions.toLocaleString("de-DE") }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.ctr }}%
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ p.position }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
