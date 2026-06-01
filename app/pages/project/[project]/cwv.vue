<script setup lang="ts">
import type { CwvStatus } from "~/composables/useProjectData";

definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const { cwvData } = await useProjectData(projectId);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Core Web Vitals" },
]);

const cwvTabs = [
  {
    label: "Übersicht",
    to: localePath(`/project/${projectId}/cwv`),
    active: true,
  },
  {
    label: "Mobile",
    to: localePath(`/project/${projectId}/cwv?device=mobile`),
  },
  {
    label: "Desktop",
    to: localePath(`/project/${projectId}/cwv?device=desktop`),
  },
];

type StatusMetric = "lcpStatus" | "inpStatus" | "clsStatus";

function countStatus(metric: StatusMetric) {
  return {
    good: cwvData.value.filter((row) => row[metric] === "good").length,
    needsImprovement: cwvData.value.filter(
      (row) => row[metric] === "needs-improvement",
    ).length,
    poor: cwvData.value.filter((row) => row[metric] === "poor").length,
  };
}

const lcpDistribution = computed(() => countStatus("lcpStatus"));
const inpDistribution = computed(() => countStatus("inpStatus"));
const clsDistribution = computed(() => countStatus("clsStatus"));

const metricStatus = (distribution: {
  good: number;
  needsImprovement: number;
  poor: number;
}): CwvStatus => {
  if (distribution.poor > 0) return "poor";
  if (distribution.needsImprovement > 0) return "needs-improvement";
  return "good";
};

const average = (metric: "lcp" | "inp" | "cls") => {
  if (cwvData.value.length === 0) return null;

  return (
    cwvData.value.reduce((sum, row) => sum + row[metric], 0) /
    cwvData.value.length
  );
};

const averageLcp = computed(() => {
  const value = average("lcp");
  return value === null ? "—" : `${value.toFixed(1)}s`;
});

const averageInp = computed(() => {
  const value = average("inp");
  return value === null ? "—" : `${Math.round(value)}ms`;
});

const averageCls = computed(() => {
  const value = average("cls");
  return value === null ? "—" : value.toFixed(2);
});
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Core Web Vitals" :crumbs="crumbs" />
    <AppPrototypeTabs :tabs="cwvTabs" />

    <section class="prototype-content space-y-4">
      <div
        class="prototype-card flex items-start gap-2 p-3 text-sm text-muted-foreground"
      >
        <Icon
          name="lucide:info"
          class="mt-0.5 size-4 shrink-0 text-primary"
          aria-hidden="true"
        />
        <p>
          Daten werden monatlich aktualisiert (eigenes CWV-Scraping) · Letzte
          Aktualisierung: 01. Mai 2026
        </p>
      </div>

      <div class="grid gap-4 lg:grid-cols-3">
        <div class="prototype-card p-4">
          <div class="mb-3 flex items-center justify-between gap-3">
            <p
              class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              LCP
            </p>
            <AppCwvBadge
              v-if="cwvData.length"
              :status="metricStatus(lcpDistribution)"
            />
          </div>
          <p class="font-mono text-2xl font-bold">{{ averageLcp }}</p>
          <p class="mt-1 text-xs text-muted-foreground">
            Largest Contentful Paint
          </p>
          <AppPrototypeDistributionBar v-bind="lcpDistribution" class="mt-4" />
        </div>

        <div class="prototype-card p-4">
          <div class="mb-3 flex items-center justify-between gap-3">
            <p
              class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              INP
            </p>
            <AppCwvBadge
              v-if="cwvData.length"
              :status="metricStatus(inpDistribution)"
            />
          </div>
          <p class="font-mono text-2xl font-bold">{{ averageInp }}</p>
          <p class="mt-1 text-xs text-muted-foreground">
            Interaction to Next Paint
          </p>
          <AppPrototypeDistributionBar v-bind="inpDistribution" class="mt-4" />
        </div>

        <div class="prototype-card p-4">
          <div class="mb-3 flex items-center justify-between gap-3">
            <p
              class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              CLS
            </p>
            <AppCwvBadge
              v-if="cwvData.length"
              :status="metricStatus(clsDistribution)"
            />
          </div>
          <p class="font-mono text-2xl font-bold">{{ averageCls }}</p>
          <p class="mt-1 text-xs text-muted-foreground">
            Cumulative Layout Shift
          </p>
          <AppPrototypeDistributionBar v-bind="clsDistribution" class="mt-4" />
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div
          class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
        >
          <h2 class="text-sm font-semibold">URL-Status nach Core Web Vitals</h2>
        </div>
        <div class="overflow-x-auto">
          <table class="prototype-table w-full min-w-[880px]">
            <thead>
              <tr>
                <th>URL</th>
                <th class="text-right">LCP</th>
                <th>Status</th>
                <th class="text-right">INP</th>
                <th>Status</th>
                <th class="text-right">CLS</th>
                <th>Status</th>
                <th>Gerät</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="entry in cwvData"
                :key="entry.url"
                class="transition-colors hover:bg-secondary/40"
              >
                <td class="font-mono text-muted-foreground">
                  {{ entry.url }}
                </td>
                <td class="text-right font-mono">{{ entry.lcp }}s</td>
                <td>
                  <AppCwvBadge :status="entry.lcpStatus" />
                </td>
                <td class="text-right font-mono">{{ entry.inp }}ms</td>
                <td>
                  <AppCwvBadge :status="entry.inpStatus" />
                </td>
                <td class="text-right font-mono">{{ entry.cls }}</td>
                <td>
                  <AppCwvBadge :status="entry.clsStatus" />
                </td>
                <td class="text-muted-foreground">Mobil</td>
              </tr>
              <tr v-if="cwvData.length === 0">
                <td colspan="8" class="text-center text-muted-foreground">
                  Keine Core-Web-Vitals-Daten vorhanden.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  </div>
</template>
