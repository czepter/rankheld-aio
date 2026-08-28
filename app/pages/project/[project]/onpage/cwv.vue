<script setup lang="ts">
import type { CwvStatus } from "~/composables/useProjectData";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Core Web Vitals",
});

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const { cwvData } = await useProjectData(projectId);
const visualPrototypeMode = computed(() => isVisualPrototypeMode(route.query));

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Core Web Vitals" },
]);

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

const displayedLcpDistribution = computed(() =>
  visualPrototypeMode.value
    ? { good: 8, needsImprovement: 2, poor: 0 }
    : lcpDistribution.value,
);
const displayedInpDistribution = computed(() =>
  visualPrototypeMode.value
    ? { good: 7, needsImprovement: 3, poor: 0 }
    : inpDistribution.value,
);
const displayedClsDistribution = computed(() =>
  visualPrototypeMode.value
    ? { good: 4, needsImprovement: 4, poor: 2 }
    : clsDistribution.value,
);

const urlStatusSummary = computed(() =>
  visualPrototypeMode.value
    ? { good: 342, needsImprovement: 78, poor: 12, total: 432 }
    : {
        good: cwvData.value.filter(
          (row) =>
            row.lcpStatus === "good" &&
            row.inpStatus === "good" &&
            row.clsStatus === "good",
        ).length,
        needsImprovement: cwvData.value.filter(
          (row) =>
            row.lcpStatus === "needs-improvement" ||
            row.inpStatus === "needs-improvement" ||
            row.clsStatus === "needs-improvement",
        ).length,
        poor: cwvData.value.filter(
          (row) =>
            row.lcpStatus === "poor" ||
            row.inpStatus === "poor" ||
            row.clsStatus === "poor",
        ).length,
        total: cwvData.value.length,
      },
);

const metricStatus = (distribution: {
  good: number;
  needsImprovement: number;
  poor: number;
}): CwvStatus => {
  if (distribution.poor > 0) return "poor";
  if (distribution.needsImprovement > 0) return "needs-improvement";
  return "good";
};

/** Averages only over pages that carry a reading for that metric — an
 *  unmeasured page is null, and treating it as 0 dragged every average
 *  towards a perfect score. */
const average = (metric: "lcp" | "inp" | "cls") => {
  const values = cwvData.value
    .map((row) => row[metric])
    .filter((value): value is number => value !== null);

  if (values.length === 0) return null;

  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const averageLcp = computed(() => {
  if (visualPrototypeMode.value) return "2.1s";

  const value = average("lcp");
  return value === null ? "—" : `${value.toFixed(1)}s`;
});

const averageInp = computed(() => {
  if (visualPrototypeMode.value) return "142ms";

  const value = average("inp");
  return value === null ? "—" : `${Math.round(value)}ms`;
});

const averageCls = computed(() => {
  if (visualPrototypeMode.value) return "0.14";

  const value = average("cls");
  return value === null ? "—" : value.toFixed(2);
});

const cwvStatusText = (status: CwvStatus | null) =>
  status === null
    ? "—"
    : status === "good"
      ? "Gut"
      : status === "needs-improvement"
        ? "Verbesserung nötig"
        : "Schlecht";

const cwvRows = computed(() =>
  cwvData.value.map((entry) => ({
    url: entry.url,
    lcp: entry.lcp === null ? "—" : `${entry.lcp}s`,
    lcpStatus: cwvStatusText(entry.lcpStatus),
    inp: entry.inp === null ? "—" : `${entry.inp}ms`,
    inpStatus: cwvStatusText(entry.inpStatus),
    cls: entry.cls === null ? "—" : String(entry.cls),
    clsStatus: cwvStatusText(entry.clsStatus),
    device: "Mobil",
  })),
);

const cwvColumns = [
  { key: "url", label: "URL" },
  { key: "lcp", label: "LCP", align: "right" as const },
  { key: "lcpStatus", label: "Status", align: "left" as const },
  { key: "inp", label: "INP", align: "right" as const },
  { key: "inpStatus", label: "Status", align: "left" as const },
  { key: "cls", label: "CLS", align: "right" as const },
  { key: "clsStatus", label: "Status", align: "left" as const },
  { key: "device", label: "Gerät" },
];
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Core Web Vitals" :crumbs="crumbs" />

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
              :status="metricStatus(displayedLcpDistribution)"
            />
          </div>
          <p class="font-mono text-2xl font-bold">{{ averageLcp }}</p>
          <p class="mt-1 text-xs text-muted-foreground">
            Largest Contentful Paint
          </p>
          <AppPrototypeDistributionBar
            v-bind="displayedLcpDistribution"
            class="mt-4"
          />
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
              :status="metricStatus(displayedInpDistribution)"
            />
          </div>
          <p class="font-mono text-2xl font-bold">{{ averageInp }}</p>
          <p class="mt-1 text-xs text-muted-foreground">
            Interaction to Next Paint
          </p>
          <AppPrototypeDistributionBar
            v-bind="displayedInpDistribution"
            class="mt-4"
          />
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
              :status="metricStatus(displayedClsDistribution)"
            />
          </div>
          <p class="font-mono text-2xl font-bold">{{ averageCls }}</p>
          <p class="mt-1 text-xs text-muted-foreground">
            Cumulative Layout Shift
          </p>
          <AppPrototypeDistributionBar
            v-bind="displayedClsDistribution"
            class="mt-4"
          />
        </div>
      </div>

      <div class="prototype-card grid grid-cols-4 overflow-hidden">
        <div class="border-r border-border px-4 py-3">
          <p class="font-mono text-xl font-bold text-success">
            {{ urlStatusSummary.good }}
          </p>
          <p class="text-xs text-muted-foreground">Gut</p>
        </div>
        <div class="border-r border-border px-4 py-3">
          <p class="font-mono text-xl font-bold text-warning">
            {{ urlStatusSummary.needsImprovement }}
          </p>
          <p class="text-xs text-muted-foreground">Verbesserungsbedarf</p>
        </div>
        <div class="border-r border-border px-4 py-3">
          <p class="font-mono text-xl font-bold text-destructive">
            {{ urlStatusSummary.poor }}
          </p>
          <p class="text-xs text-muted-foreground">Schlecht</p>
        </div>
        <div class="px-4 py-3">
          <p class="font-mono text-xl font-bold">
            {{ urlStatusSummary.total }}
          </p>
          <p class="text-xs text-muted-foreground">Gesamt</p>
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div
          class="flex items-center justify-between gap-3 border-b border-border px-4 py-3"
        >
          <h2 class="text-sm font-semibold">URL-Status nach Core Web Vitals</h2>
        </div>
        <div class="overflow-x-auto">
          <AppPrototypeDataTable
            :columns="cwvColumns"
            :rows="cwvRows"
            empty-text="Keine Core-Web-Vitals-Daten vorhanden."
          />
        </div>
      </div>
    </section>
  </div>
</template>
