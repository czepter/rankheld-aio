<script setup lang="ts">
import type { SitemapStatus } from "~/composables/useProjectData";
import { formatInt } from "~/utils/prototype-format";
import { projectSitemapPath } from "~~/shared/utils/project-sitemap-paths";

definePageMeta({ middleware: "auth", layout: "app", title: "Sitemaps" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const { sitemaps } = await useProjectData(projectId);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Sitemaps" },
]);

const statusConfig: Record<SitemapStatus, { label: string; classes: string }> =
  {
    ok: {
      label: "Erfolg",
      classes:
        "text-success bg-[rgba(74,222,128,0.1)] border-[rgba(74,222,128,0.25)]",
    },
    warn: {
      label: "Warnung",
      classes:
        "text-warning bg-[rgba(251,191,36,0.1)] border-[rgba(251,191,36,0.25)]",
    },
    error: {
      label: "Fehler",
      classes:
        "text-destructive bg-[rgba(248,113,113,0.1)] border-[rgba(248,113,113,0.25)]",
    },
  };

const lastReadAt = (lastRead?: string) => lastRead ?? "Nicht verfügbar";

const sitemapRows = computed(() =>
  sitemaps.value.map((sitemap) => ({
    cuid: sitemap.cuid,
    detailPath: projectSitemapPath(projectId, sitemap),
    sitemap: sitemap.url,
    source: sitemap.source ?? "Eingetragen",
    type: sitemap.isIndex ? "Sitemap-Index" : "Sitemap",
    submitted: sitemap.submitted,
    lastRead: lastReadAt(sitemap.lastRead),
    discovered: formatInt(sitemap.discovered),
    status: statusConfig[sitemap.status].label,
    action: "Details anzeigen",
  })),
);

const sitemapRowTo = (row: Record<string, unknown>) =>
  typeof row.detailPath === "string" ? row.detailPath : undefined;

const sitemapColumns = [
  { key: "sitemap", label: "Sitemap" },
  { key: "source", label: "Quelle" },
  { key: "type", label: "Typ" },
  { key: "submitted", label: "Eingereicht", align: "left" as const },
  { key: "lastRead", label: "Zuletzt gelesen", align: "left" as const },
  { key: "discovered", label: "Entdeckte URLs", align: "right" as const },
  { key: "status", label: "Status" },
  { key: "action", label: "Aktion", align: "right" as const },
];
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Sitemaps" :crumbs="crumbs" />

    <section class="prototype-content space-y-4">
      <div class="prototype-card p-4">
        <div class="mb-3 flex items-center justify-between">
          <h2 class="text-sm font-semibold">Sitemap einreichen</h2>
          <Button size="sm" variant="outline" disabled>Schließen</Button>
        </div>
        <label
          for="sitemap-url"
          class="mb-1 block text-[11px] uppercase tracking-wider text-muted-foreground"
        >
          Sitemap-URL
        </label>
        <div class="flex gap-2">
          <input
            id="sitemap-url"
            class="flex-1 rounded-sm border border-border bg-secondary px-3 py-2 font-mono text-sm"
            value="https://www.50mm-freunde.de/"
            readonly
          />
          <Button class="bg-primary text-primary-foreground" disabled>
            Einreichen
          </Button>
        </div>
      </div>

      <div class="prototype-card overflow-hidden">
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">Sitemaps</h2>
        </div>
        <div class="overflow-x-auto">
          <AppPrototypeDataTable
            :columns="sitemapColumns"
            :rows="sitemapRows"
            :row-to="sitemapRowTo"
            empty-text="Keine Sitemaps gefunden."
          />
        </div>
        <div
          class="border-t border-border px-4 py-2 text-xs text-muted-foreground"
        >
          {{ formatInt(sitemaps.length) }} Sitemaps angezeigt ·
          {{
            formatInt(
              sitemaps.reduce(
                (total, sitemap) => total + sitemap.discovered,
                0,
              ),
            )
          }}
          URLs insgesamt entdeckt
        </div>
      </div>
    </section>
  </div>
</template>
