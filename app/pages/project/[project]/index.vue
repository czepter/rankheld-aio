<script setup lang="ts">
import {
  displayUrl,
  formatInt,
  formatPct,
  formatPosition,
} from "~/utils/prototype-format";

definePageMeta({
  middleware: "auth",
  layout: "app",
});

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const gscStatus = computed(() =>
  typeof route.query.gsc === "string" ? route.query.gsc : "",
);
const { project, queries, pages, performanceSummary } =
  await useProjectData(projectId);

if (!project.value) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

const performanceTabs = [
  { label: "Übersicht", to: localePath(`/project/${projectId}`), active: true },
  { label: "Suchanfragen", to: localePath(`/project/${projectId}/queries`) },
  { label: "Seiten", to: localePath(`/project/${projectId}/pages`) },
  { label: "Geräte" },
  { label: "Länder" },
];

const queryColumns = [
  { key: "query", label: "Suchanfrage" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
];

const pageColumns = [
  { key: "page", label: "Seite" },
  { key: "clicks", label: "Klicks", align: "right" as const },
  { key: "impressions", label: "Impressionen", align: "right" as const },
  { key: "ctr", label: "CTR", align: "right" as const },
  { key: "position", label: "Pos.", align: "right" as const },
];

const topQueryRows = computed(() =>
  queries.value.slice(0, 8).map((query) => ({
    query: query.query,
    clicks: formatInt(query.clicks),
    ctr: formatPct(query.ctr),
    position: formatPosition(query.position),
    to: localePath(
      `/project/${projectId}/keywords/${encodeURIComponent(query.query)}`,
    ),
  })),
);

const topPageRows = computed(() =>
  pages.value.slice(0, 8).map((page) => ({
    page: displayUrl(page.url),
    clicks: formatInt(page.clicks),
    impressions: formatInt(page.impressions),
    ctr: formatPct(page.ctr),
    position: formatPosition(page.position),
    to: localePath(
      `/project/${projectId}/pages/${encodeURIComponent(page.url)}`,
    ),
  })),
);

const rowDestination = (row: Record<string, string | number>) =>
  typeof row.to === "string" ? row.to : undefined;
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Performance" />
    <AppPrototypeTabs :tabs="performanceTabs" />

    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #filters>
          <Button variant="outline" size="sm" class="text-xs">
            Zeitraum: Letzte 3 Monate
          </Button>
          <Button variant="outline" size="sm" class="text-xs">
            Suchtyp: Web
          </Button>
          <Button variant="outline" size="sm" class="text-xs">
            Land: Alle Länder
          </Button>
          <Button variant="outline" size="sm" class="text-xs">
            Gerät: Alle Geräte
          </Button>
        </template>

        <template #actions>
          <NuxtLink
            :to="`/api/gsc/oauth-start?projectCuid=${encodeURIComponent(projectId)}`"
            class="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-all hover:bg-primary/90"
          >
            <Icon name="lucide:link" class="size-4" aria-hidden="true" />
            GSC verbinden
          </NuxtLink>
          <Button variant="outline">Daten exportieren</Button>
        </template>
      </AppPrototypeToolbar>

      <div
        v-if="gscStatus"
        class="rounded-md border border-border bg-secondary px-4 py-3 text-sm text-muted-foreground"
      >
        <span v-if="gscStatus === 'missing-refresh-token'">
          Google hat keinen Refresh Token geliefert. Bitte starte die Verbindung
          erneut.
        </span>
        <span v-else-if="gscStatus === 'connected'">
          GSC-Property verbunden. Der Sync läuft im Hintergrund.
        </span>
        <span v-else> GSC-Status: {{ gscStatus }} </span>
      </div>

      <div
        class="grid grid-cols-4 gap-0 overflow-hidden rounded-md border border-border"
      >
        <AppMetricCard
          label="Klicks"
          :value="formatInt(performanceSummary.clicks)"
          :change="performanceSummary.clicksDelta"
          tone="success"
        />
        <AppMetricCard
          label="Impressionen"
          :value="formatInt(performanceSummary.impressions)"
          :change="performanceSummary.impressionsDelta"
          tone="success"
        />
        <AppMetricCard
          label="CTR"
          :value="formatPct(performanceSummary.ctr)"
          :change="performanceSummary.ctrDelta"
          tone="success"
        />
        <AppMetricCard
          label="Ø Position"
          :value="formatPosition(performanceSummary.position)"
          :change="performanceSummary.positionDelta"
          tone="success"
        />
      </div>

      <AppPrototypeTrendChart />

      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Top Suchanfragen</h2>
            <NuxtLink
              :to="localePath(`/project/${projectId}/queries`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Mehr anzeigen
            </NuxtLink>
          </div>
          <AppPrototypeDataTable
            :columns="queryColumns"
            :rows="topQueryRows"
            :row-to="rowDestination"
          />
        </div>

        <div class="prototype-card overflow-hidden">
          <div
            class="flex items-center justify-between border-b border-border px-4 py-3"
          >
            <h2 class="text-sm font-semibold">Top Seiten</h2>
            <NuxtLink
              :to="localePath(`/project/${projectId}/pages`)"
              class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
            >
              Mehr anzeigen
            </NuxtLink>
          </div>
          <AppPrototypeDataTable
            :columns="pageColumns"
            :rows="topPageRows"
            :row-to="rowDestination"
          />
        </div>
      </div>
    </section>
  </div>
</template>
