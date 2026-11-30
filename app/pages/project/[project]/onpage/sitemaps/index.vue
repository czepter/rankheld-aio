<script setup lang="ts">
import type { SitemapStatus } from "~/composables/useProjectData";
import { formatInt } from "~/utils/prototype-format";
import { readyCount, sumOf } from "~/utils/rh-list";
import { sectionState } from "~/utils/section-state";
import { sitemapSourceLabel } from "~/utils/sitemap-source";
import { projectSitemapPath } from "~~/shared/utils/project-sitemap-paths";

// Vue's ESLint template parser reads a bare `|` in a template as a filter.
type ChipTone = "ok" | "warn" | "bad";

definePageMeta({ middleware: "auth", layout: "app", title: "Sitemaps" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const { sitemaps, sitemapsStatus } = await useProjectData(projectId);
const sitemapsState = computed(() =>
  sectionState(sitemapsStatus.value, sitemaps.value),
);

const description = computed(
  () =>
    `${readyCount(sitemapsState.value, sitemaps.value.length)} Sitemaps sagen, welche Seiten Google bei dir finden soll.`,
);

const statusConfig: Record<
  SitemapStatus,
  { label: string; tone: "ok" | "warn" | "bad" }
> = {
  ok: { label: "Erfolg", tone: "ok" },
  warn: { label: "Warnung", tone: "warn" },
  error: { label: "Fehler", tone: "bad" },
};

const sumText = computed(
  () =>
    `${formatInt(sumOf(sitemaps.value.map((sitemap) => sitemap.discovered)))} URLs insgesamt entdeckt`,
);

const lastReadAt = (lastRead?: string) => lastRead ?? "Nicht verfügbar";

const sitemapRows = computed(() =>
  sitemaps.value.map((sitemap) => ({
    cuid: sitemap.cuid,
    detailPath: projectSitemapPath(projectId, sitemap),
    sitemap: sitemap.url,
    source: sitemapSourceLabel(t, sitemap.source),
    type: sitemap.isIndex ? "Sitemap-Index" : "Sitemap",
    lastRead: lastReadAt(sitemap.lastRead),
    discovered: formatInt(sitemap.discovered),
    status: statusConfig[sitemap.status].label,
    statusTone: statusConfig[sitemap.status].tone,
    action: "Details anzeigen",
  })),
);

const sitemapRowTo = (row: Record<string, unknown>) =>
  typeof row.detailPath === "string" ? row.detailPath : undefined;

const sitemapColumns = [
  { key: "sitemap", label: "Sitemap", clip: true },
  { key: "source", label: "Quelle" },
  { key: "type", label: "Typ" },
  { key: "lastRead", label: "Zuletzt gelesen", align: "left" as const },
  { key: "discovered", label: "Entdeckte URLs", align: "right" as const },
  { key: "status", label: "Status" },
  { key: "action", label: "Aktion", align: "right" as const },
];
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader title="Sitemaps" :description="description" />

    <RhListTable
      class="mt-[26px]"
      :columns="sitemapColumns"
      :rows="sitemapRows"
      :state="sitemapsState"
      :sum-text="sumText"
      :row-to="sitemapRowTo"
      empty-text="Keine Sitemaps gefunden."
    >
      <template #cell-status="{ row }">
        <RhChip :tone="row.statusTone as ChipTone">{{ row.status }}</RhChip>
      </template>
    </RhListTable>
  </div>
</template>
