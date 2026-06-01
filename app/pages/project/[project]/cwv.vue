<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const projectId = route.params.project as string;
const { cwvData } = await useProjectData(projectId);

const overallStatus = computed(() => {
  const poor = cwvData.value.filter(
    (e) =>
      e.lcpStatus === "poor" ||
      e.inpStatus === "poor" ||
      e.clsStatus === "poor",
  ).length;
  const ni = cwvData.value.filter(
    (e) =>
      e.lcpStatus === "needs-improvement" ||
      e.inpStatus === "needs-improvement" ||
      e.clsStatus === "needs-improvement",
  ).length;
  if (poor > 0) return "poor";
  if (ni > 0) return "needs-improvement";
  return "good";
});
</script>

<template>
  <div class="p-6">
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <div class="flex items-center gap-3">
        <h1 class="text-lg font-bold tracking-tight">Core Web Vitals</h1>
        <CwvBadge :status="overallStatus" />
      </div>
    </div>

    <!-- Summary cards -->
    <div class="grid grid-cols-3 gap-4 mb-8">
      <div class="border border-border rounded-md bg-card p-5">
        <p
          class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70 mb-3"
        >
          LCP (avg)
        </p>
        <p class="text-2xl font-bold font-mono">
          {{
            cwvData.length > 0
              ? (
                  cwvData.reduce((s, e) => s + e.lcp, 0) / cwvData.length
                ).toFixed(1)
              : "—"
          }}s
        </p>
        <p class="text-xs text-muted-foreground mt-1">Good: &lt; 2.5s</p>
      </div>
      <div class="border border-border rounded-md bg-card p-5">
        <p
          class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70 mb-3"
        >
          INP (avg)
        </p>
        <p class="text-2xl font-bold font-mono">
          {{
            cwvData.length > 0
              ? Math.round(
                  cwvData.reduce((s, e) => s + e.inp, 0) / cwvData.length,
                )
              : "—"
          }}ms
        </p>
        <p class="text-xs text-muted-foreground mt-1">Good: &lt; 200ms</p>
      </div>
      <div class="border border-border rounded-md bg-card p-5">
        <p
          class="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground opacity-70 mb-3"
        >
          CLS (avg)
        </p>
        <p class="text-2xl font-bold font-mono">
          {{
            cwvData.length > 0
              ? (
                  cwvData.reduce((s, e) => s + e.cls, 0) / cwvData.length
                ).toFixed(2)
              : "—"
          }}
        </p>
        <p class="text-xs text-muted-foreground mt-1">Good: &lt; 0.1</p>
      </div>
    </div>

    <!-- Per-URL table -->
    <div class="border border-border rounded-md bg-card overflow-hidden">
      <div class="px-5 py-3.5 border-b border-border">
        <h2 class="text-sm font-semibold">Per-URL Breakdown</h2>
      </div>
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-[11px] text-muted-foreground uppercase tracking-wider bg-secondary/30"
          >
            <th class="text-left px-5 py-3 font-medium">URL</th>
            <th class="text-right px-5 py-3 font-medium">LCP</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
            <th class="text-right px-5 py-3 font-medium">INP</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
            <th class="text-right px-5 py-3 font-medium">CLS</th>
            <th class="text-center px-5 py-3 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="entry in cwvData"
            :key="entry.url"
            class="border-b border-border last:border-0 hover:bg-secondary/40 transition-colors"
          >
            <td class="px-5 py-2.5 font-mono text-[13px] text-primary/80">
              {{ entry.url }}
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ entry.lcp }}s
            </td>
            <td class="px-5 py-2.5 text-center">
              <CwvBadge :status="entry.lcpStatus" />
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ entry.inp }}ms
            </td>
            <td class="px-5 py-2.5 text-center">
              <CwvBadge :status="entry.inpStatus" />
            </td>
            <td class="px-5 py-2.5 text-right font-mono text-[13px]">
              {{ entry.cls }}
            </td>
            <td class="px-5 py-2.5 text-center">
              <CwvBadge :status="entry.clsStatus" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
