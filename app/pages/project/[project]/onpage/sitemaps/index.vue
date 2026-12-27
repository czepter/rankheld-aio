<script setup lang="ts">
import type { SitemapStatus } from "~/composables/useProjectData";
import { formatInt } from "~/utils/prototype-format";
import { readyCount, sumOf } from "~/utils/rh-list";
import { sectionState } from "~/utils/section-state";
import { sitemapSourcesLabel } from "~/utils/sitemap-source";
import { searchConsoleSummary } from "~/utils/sitemap-search-console";
import { projectSitemapPath } from "~~/shared/utils/project-sitemap-paths";

// Vue's ESLint template parser reads a bare `|` in a template as a filter.
type ChipTone = "ok" | "warn" | "bad" | "neutral";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.onpage.sitemaps",
});

const route = useRoute();
const { t } = useI18n();
const projectId = route.params.project as string;
const { sitemaps, sitemapsStatus } = await useProjectData(
  projectId,
  undefined,
  { feeds: ["sitemaps"] },
);
const actions = useSitemapActions(projectId);
const adding = ref(false);
const sitemapsState = computed(() =>
  sectionState(sitemapsStatus.value, sitemaps.value),
);

const description = computed(
  () => `${readyCount(sitemapsState.value, sitemaps.value.length)} Sitemaps.`,
);

const statusConfig: Record<
  SitemapStatus,
  { label: string; tone: "ok" | "warn" | "bad" }
> = {
  ok: { label: "Erfolg", tone: "ok" },
  warn: { label: "Warnung", tone: "warn" },
  error: { label: "Fehler", tone: "bad" },
};

/* An ignored sitemap is not read, so what it holds is not discovered. */
const sumText = computed(
  () =>
    `${formatInt(
      sumOf(
        sitemaps.value
          .filter((sitemap) => sitemap.state !== "ignored")
          .map((sitemap) => sitemap.discovered),
      ),
    )} URLs insgesamt entdeckt`,
);

const lastReadAt = (lastRead?: string) =>
  lastRead ?? t("detail.sitemap.neverRead");

const sitemapRows = computed(() =>
  sitemaps.value.map((sitemap) => {
    const ignored = sitemap.state === "ignored";
    return {
      cuid: sitemap.cuid,
      detailPath: projectSitemapPath(projectId, sitemap),
      sitemap: sitemap.url,
      source: sitemapSourcesLabel(t, sitemap.sources),
      type: sitemap.isIndex ? "Sitemap-Index" : "Sitemap",
      lastRead: lastReadAt(sitemap.lastRead),
      searchConsole: searchConsoleSummary(t, sitemap.searchConsole),
      discovered: formatInt(sitemap.discovered),
      /* Ignoring outranks the last read: it is the reason nothing is read. */
      status: ignored
        ? t("detail.sitemap.status.ignored")
        : statusConfig[sitemap.status].label,
      statusTone: ignored ? "neutral" : statusConfig[sitemap.status].tone,
      ignored: ignored ? 1 : 0,
    };
  }),
);

const sitemapRowTo = (row: Record<string, unknown>) =>
  typeof row.detailPath === "string" ? row.detailPath : undefined;

const sitemapColumns = [
  { key: "sitemap", label: "Sitemap", clip: true },
  { key: "source", label: "Quelle" },
  { key: "type", label: "Typ" },
  { key: "lastRead", label: "Zuletzt gelesen", align: "left" as const },
  { key: "searchConsole", label: "Search Console" },
  { key: "discovered", label: "Entdeckte URLs", align: "right" as const },
  { key: "status", label: "Status" },
  {
    key: "action",
    label: "Aktion",
    ariaLabel: "Aktionen",
    align: "right" as const,
  },
];
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader title="Sitemaps" :description="description">
      <template #actions>
        <AppCapabilityGate
          capability="project.write"
          :label="$t('detail.sitemap.actions.add')"
        >
          <RhButton variant="secondary" @click="adding = true">
            <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
            {{ $t("detail.sitemap.actions.add") }}
          </RhButton>
        </AppCapabilityGate>
      </template>
    </RhPageHeader>

    <RhListTable
      class="mt-[26px]"
      :columns="sitemapColumns"
      :rows="sitemapRows"
      :state="sitemapsState"
      :sum-text="sumText"
      :row-to="sitemapRowTo"
      empty-text="Keine Sitemaps."
    >
      <template #cell-status="{ row }">
        <RhChip :tone="row.statusTone as ChipTone">{{ row.status }}</RhChip>
      </template>
      <template #cell-action="{ row }">
        <AppSitemapMenu
          :label="$t('detail.sitemap.actions.menu', { url: row.sitemap })"
          openable
          :ignored="row.ignored === 1"
          :disabled="actions.busy.value"
          @open="navigateTo(sitemapRowTo(row))"
          @refresh="actions.refresh(String(row.cuid))"
          @ignore="actions.ignore(String(row.cuid))"
          @unignore="actions.unignore(String(row.cuid))"
          @remove="actions.remove(String(row.cuid))"
        />
      </template>
    </RhListTable>

    <AppSitemapAddDialog v-model:open="adding" :project-id="projectId" />
  </div>
</template>
