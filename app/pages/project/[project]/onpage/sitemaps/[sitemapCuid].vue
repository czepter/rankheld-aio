<script setup lang="ts">
import type { SitemapRow, SitemapStatus } from "~/composables/useProjectData";
import { formatInt } from "~/utils/prototype-format";

definePageMeta({ middleware: "auth", layout: "app", title: "Sitemap-Details" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const sitemapCuid = route.params.sitemapCuid as string;
const { sitemaps } = await useProjectData(projectId);

const selectedSitemap = computed<SitemapRow | null>(
  () => sitemaps.value.find((sitemap) => sitemap.cuid === sitemapCuid) ?? null,
);

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  {
    label: "Sitemaps",
    to: localePath(`/project/${projectId}/onpage/sitemaps`),
  },
  { label: "Details" },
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

const statusDetails = computed(() =>
  selectedSitemap.value
    ? statusConfig[selectedSitemap.value.status]
    : statusConfig.warn,
);

const lastReadAt = (lastRead?: string) => lastRead ?? "Nicht verfügbar";
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Sitemap-Details" :crumbs="crumbs" />

    <section class="prototype-content space-y-4">
      <div v-if="selectedSitemap" class="prototype-card overflow-hidden">
        <div
          class="flex flex-col gap-3 border-b border-border px-4 py-3 md:flex-row md:items-start md:justify-between"
        >
          <div class="min-w-0">
            <h2 class="text-sm font-semibold">Sitemap-Details</h2>
            <p class="mt-1 break-all font-mono text-sm text-foreground">
              {{ selectedSitemap.url }}
            </p>
          </div>
          <span
            :class="[
              'inline-flex shrink-0 items-center rounded-sm border px-2 py-1 text-xs font-medium',
              statusDetails.classes,
            ]"
          >
            {{ statusDetails.label }}
          </span>
        </div>

        <div class="grid gap-px bg-border md:grid-cols-4">
          <div class="bg-card p-4">
            <div
              class="text-[11px] uppercase tracking-wider text-muted-foreground"
            >
              Entdeckte URLs
            </div>
            <div class="mt-2 text-2xl tabular-nums">
              {{ formatInt(selectedSitemap.discovered) }}
            </div>
          </div>
          <div class="bg-card p-4">
            <div
              class="text-[11px] uppercase tracking-wider text-muted-foreground"
            >
              Indexierte URLs
            </div>
            <div class="mt-2 text-2xl tabular-nums">
              {{ formatInt(selectedSitemap.indexed) }}
            </div>
          </div>
          <div class="bg-card p-4">
            <div
              class="text-[11px] uppercase tracking-wider text-muted-foreground"
            >
              Zuletzt gelesen
            </div>
            <div class="mt-2 text-sm">
              {{ lastReadAt(selectedSitemap.lastRead) }}
            </div>
          </div>
          <div class="bg-card p-4">
            <div
              class="text-[11px] uppercase tracking-wider text-muted-foreground"
            >
              Typ
            </div>
            <div class="mt-2 text-sm">
              {{ selectedSitemap.isIndex ? "Sitemap-Index" : "Sitemap" }}
            </div>
          </div>
        </div>

        <dl class="grid gap-4 px-4 py-4 text-sm md:grid-cols-3">
          <div>
            <dt class="text-xs text-muted-foreground">Quelle</dt>
            <dd class="mt-1 text-foreground">
              {{ selectedSitemap.source ?? "Eingetragen" }}
            </dd>
          </div>
          <div>
            <dt class="text-xs text-muted-foreground">Eingereicht</dt>
            <dd class="mt-1 text-foreground">
              {{ selectedSitemap.submitted }}
            </dd>
          </div>
          <div>
            <dt class="text-xs text-muted-foreground">Abrufstatus</dt>
            <dd class="mt-1 text-foreground">{{ statusDetails.label }}</dd>
          </div>
        </dl>
      </div>

      <div
        v-else
        class="prototype-card px-4 py-8 text-sm text-muted-foreground"
      >
        Sitemap nicht gefunden.
      </div>
    </section>
  </div>
</template>
