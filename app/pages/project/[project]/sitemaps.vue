<script setup lang="ts">
import type { SitemapStatus } from "~/composables/useProjectData";
import { formatInt } from "~/utils/prototype-format";

definePageMeta({ middleware: "auth", layout: "app" });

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
          <h2 class="text-sm font-semibold">Eingereichte Sitemaps</h2>
        </div>
        <div class="overflow-x-auto">
          <table class="prototype-table w-full">
            <thead>
              <tr>
                <th>Sitemap</th>
                <th>Typ</th>
                <th>Eingereicht</th>
                <th>Zuletzt gelesen</th>
                <th class="text-right">Entdeckte URLs</th>
                <th>Status</th>
                <th class="text-right">Aktion</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="s in sitemaps"
                :key="s.url"
                class="transition-colors hover:bg-secondary/40"
              >
                <td class="font-mono text-primary/90">
                  {{ s.url }}
                </td>
                <td class="text-muted-foreground">
                  {{ s.isIndex ? "Sitemap-Index" : "Sitemap" }}
                </td>
                <td class="text-muted-foreground">
                  {{ s.submitted }}
                </td>
                <td class="text-muted-foreground">
                  {{ lastReadAt(s.lastRead) }}
                </td>
                <td class="text-right font-mono">
                  {{ formatInt(s.discovered) }}
                </td>
                <td>
                  <span
                    :class="[
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium',
                      statusConfig[s.status].classes,
                    ]"
                  >
                    {{ statusConfig[s.status].label }}
                  </span>
                </td>
                <td class="text-right">
                  <Button variant="outline" size="sm" class="text-xs" disabled>
                    Neu abrufen
                  </Button>
                </td>
              </tr>
              <tr v-if="!sitemaps.length">
                <td
                  colspan="7"
                  class="text-center text-sm text-muted-foreground"
                >
                  Keine Sitemaps eingereicht.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div
          class="border-t border-border px-4 py-2 text-xs text-muted-foreground"
        >
          {{ formatInt(sitemaps.length) }} Sitemaps eingereicht ·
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
