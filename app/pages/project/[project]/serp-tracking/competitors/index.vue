<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Competitors" });

type CompetitorDto = {
  id: string;
  domain: string;
  label: string | null;
  avgPosition: number | null;
  coveragePct: number;
  visibilityScore: number;
  visibilityWeighted: boolean;
  overlapCount: number;
};
type Suggestion = {
  domain: string;
  occurrenceCount: number;
  avgPosition: number | null;
};

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

// SSR cookie forwarding — without this, a direct/refresh load of this page
// 401s server-side and both lists render empty even when data exists. Same
// bug class as the groups pages had; see fetchOptionsForSsr() in
// app/composables/useKeywordRankings.ts.
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, refresh } = await useAsyncData(
  `tracked-competitors:${projectId}`,
  () =>
    $fetch<{ competitors: CompetitorDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors`,
      fetchOptions,
    ),
  { default: () => ({ competitors: [] }) },
);

const { data: suggestionsData, refresh: refreshSuggestions } =
  await useAsyncData(
    `tracked-competitors-suggestions:${projectId}`,
    () =>
      $fetch<{ suggestions: Suggestion[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions`,
        fetchOptions,
      ),
    { default: () => ({ suggestions: [] }) },
  );

// Own-project baseline so competitor numbers have something to compare
// against — the same rankings summary the SERP rankings page uses.
const { data: rankingsData } = useKeywordRankings(projectId);

const domainInput = ref("");
const labelInput = ref("");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);
const addDialogOpen = ref(false);

async function addCompetitor(domain: string, label?: string) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/competitors`, {
      method: "POST",
      body: { domain, label },
    });
    domainInput.value = "";
    labelInput.value = "";
    addDialogOpen.value = false;
    await Promise.all([refresh(), refreshSuggestions()]);
  } catch {
    errorMessage.value = t("serp.competitors.errorSubmit");
  } finally {
    submitting.value = false;
  }
}

async function removeCompetitor(id: string) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
  await refresh();
}

async function declineSuggestion(domain: string) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions/${encodeURIComponent(domain)}/decline`,
    { method: "POST" },
  );
  await refreshSuggestions();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.competitors.title") },
]);

const suggestionColumns = computed(() => [
  { key: "domain", label: t("serp.competitors.columns.domain") },
  {
    key: "avgPosition",
    label: t("serp.competitors.columns.avgPosition"),
    align: "right" as const,
  },
  { key: "occurrence", label: "", align: "right" as const },
  { key: "actions", label: "" },
]);

const suggestionRows = computed(() =>
  suggestionsData.value.suggestions.map((s) => ({
    domain: s.domain,
    avgPosition: s.avgPosition ?? "—",
    occurrence: t("serp.competitors.occurrenceCount", {
      count: s.occurrenceCount,
    }),
  })),
);

const competitorColumns = computed(() => [
  { key: "domain", label: t("serp.competitors.columns.domain") },
  { key: "label", label: t("serp.competitors.columns.label") },
  {
    key: "avgPosition",
    label: t("serp.competitors.columns.avgPosition"),
    align: "right" as const,
  },
  {
    key: "coverage",
    label: t("serp.competitors.columns.coverage"),
    align: "right" as const,
  },
  {
    key: "visibility",
    label: t("serp.competitors.columns.visibility"),
    align: "right" as const,
  },
  {
    key: "overlap",
    label: t("serp.competitors.columns.overlap"),
    align: "right" as const,
  },
  { key: "actions", label: "" },
]);

function competitorRowFor(c: CompetitorDto) {
  return {
    id: c.id,
    domain: c.domain,
    label: c.label ?? "—",
    avgPosition: c.avgPosition ?? "—",
    coverage: `${c.coveragePct.toFixed(1)}%`,
    visibility: `${c.visibilityScore.toFixed(1)}%`,
    overlap: c.overlapCount,
  };
}

const competitorRows = computed(() =>
  data.value.competitors.map(competitorRowFor),
);

// Baseline strip — the project's own numbers, same shape as the competitor
// columns, so competitor figures have something to compare against instead
// of floating with no reference.
const baseline = computed(() => {
  const s = rankingsData.value.summary;
  return {
    avgPosition: s.avgPosition ?? "—",
    coverage: `${s.trackedCount > 0 ? ((s.rankingCount / s.trackedCount) * 100).toFixed(1) : "0.0"}%`,
    visibility: `${s.visibilityScore.toFixed(1)}%`,
  };
});
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="$t('serp.competitors.title')"
      :crumbs="crumbs"
    >
      <template #actions>
        <Dialog v-model:open="addDialogOpen">
          <DialogTrigger as-child>
            <Button>
              <Icon name="lucide:plus" class="size-4" />
              {{ $t("serp.competitors.addButton") }}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{{
                $t("serp.competitors.dialogTitle")
              }}</DialogTitle>
              <DialogDescription>{{
                $t("serp.competitors.dialogDescription")
              }}</DialogDescription>
            </DialogHeader>
            <div class="space-y-3">
              <div class="space-y-1">
                <label for="competitor-domain" class="text-xs font-medium">{{
                  $t("serp.competitors.domainLabel")
                }}</label>
                <input
                  id="competitor-domain"
                  v-model="domainInput"
                  type="text"
                  :placeholder="$t('serp.competitors.domainPlaceholder')"
                  class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                />
              </div>
              <div class="space-y-1">
                <label for="competitor-label" class="text-xs font-medium">{{
                  $t("serp.competitors.labelLabel")
                }}</label>
                <input
                  id="competitor-label"
                  v-model="labelInput"
                  type="text"
                  class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                />
              </div>
              <p v-if="errorMessage" class="text-xs text-destructive">
                {{ errorMessage }}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" @click="addDialogOpen = false">{{
                $t("serp.competitors.cancel")
              }}</Button>
              <Button
                :disabled="submitting || !domainInput.trim()"
                @click="addCompetitor(domainInput, labelInput || undefined)"
              >
                {{
                  submitting
                    ? $t("serp.competitors.submitting")
                    : $t("serp.competitors.submit")
                }}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-6">
      <div class="prototype-card space-y-2 p-4">
        <h2 class="text-sm font-semibold">
          {{ $t("serp.competitors.suggestionsTitle") }}
        </h2>
        <AppEmptyState
          v-if="suggestionRows.length === 0"
          icon="lucide:search"
          :title="$t('serp.competitors.suggestionsEmptyTitle')"
          :description="$t('serp.competitors.suggestionsEmpty')"
        />
        <AppPrototypeDataTable
          v-else
          :columns="suggestionColumns"
          :rows="suggestionRows"
        >
          <template #cell-actions="{ row }">
            <span class="flex justify-end gap-2">
              <Button
                size="sm"
                @click.stop="addCompetitor(row.domain as string)"
                >{{ $t("serp.competitors.add") }}</Button
              >
              <Button
                variant="outline"
                size="sm"
                @click.stop="declineSuggestion(row.domain as string)"
              >
                {{ $t("serp.competitors.decline") }}
              </Button>
            </span>
          </template>
        </AppPrototypeDataTable>
      </div>

      <div class="prototype-card overflow-hidden">
        <AppEmptyState
          v-if="competitorRows.length === 0"
          icon="lucide:swords"
          :title="$t('serp.competitors.emptyStateTitle')"
          :description="$t('serp.competitors.empty')"
        />
        <template v-else>
          <div
            class="flex items-center gap-6 border-b border-border bg-secondary/30 px-4 py-2 text-xs"
          >
            <span class="font-medium text-foreground">{{
              $t("serp.competitors.baselineLabel")
            }}</span>
            <span class="text-muted-foreground"
              >{{ $t("serp.competitors.columns.avgPosition") }}:
              <span class="font-mono tabular-nums text-foreground">{{
                baseline.avgPosition
              }}</span></span
            >
            <span class="text-muted-foreground"
              >{{ $t("serp.competitors.columns.coverage") }}:
              <span class="font-mono tabular-nums text-foreground">{{
                baseline.coverage
              }}</span></span
            >
            <span class="text-muted-foreground"
              >{{ $t("serp.competitors.columns.visibility") }}:
              <span class="font-mono tabular-nums text-foreground">{{
                baseline.visibility
              }}</span></span
            >
          </div>
          <AppPrototypeDataTable
            :columns="competitorColumns"
            :rows="competitorRows"
          >
            <template #cell-avgPosition="{ row }">
              <span class="font-mono tabular-nums">{{ row.avgPosition }}</span>
            </template>
            <template #cell-coverage="{ row }">
              <span class="font-mono tabular-nums">{{ row.coverage }}</span>
            </template>
            <template #cell-visibility="{ row }">
              <span class="font-mono tabular-nums">{{ row.visibility }}</span>
            </template>
            <template #cell-overlap="{ row }">
              <span class="font-mono tabular-nums">{{ row.overlap }}</span>
            </template>
            <template #cell-actions="{ row }">
              <Button
                variant="outline"
                size="sm"
                @click.stop="removeCompetitor(row.id as string)"
              >
                {{ $t("serp.competitors.remove") }}
              </Button>
            </template>
          </AppPrototypeDataTable>
        </template>
      </div>
    </section>
  </div>
</template>
