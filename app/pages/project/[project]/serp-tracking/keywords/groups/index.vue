<script setup lang="ts">
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";
import { formatKeywordGroupRuleText } from "~/utils/keyword-group-rule-display";
import { sectionState } from "~/utils/section-state";
import { serpGroupRuleTree } from "~/utils/serp-group-rule-tree";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "serp.groups.title",
});

type NullableNumber = number | null;

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const { can } = useProjectCapabilities();

type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
  rankedCount: number;
  change: number | null;
  rules: { mode: string; term: string }[];
};

// SSR cookie forwarding — without this, a direct/refresh load of this page
// 401s server-side (auth.api.getSession sees no session), useAsyncData's
// `default` kicks in, and the page renders "no groups" even when groups
// exist. Same pattern as useKeywordRankings.ts's fetchOptionsForSsr() and
// the rankings page's inline groupsFetchOptions.
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, status, refresh } = await useAsyncData(
  `tracked-keyword-groups:${projectId}`,
  () =>
    $fetch<{ groups: TrackedKeywordGroupDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

const listState = computed(() => sectionState(status.value, data.value));
const listLabels = useRhListLabels();

const showForm = ref(false);
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

async function onSubmit(payload: {
  name: string;
  rules: KeywordGroupRuleInput[];
}) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      {
        method: "POST",
        body: payload,
      },
    );
    showForm.value = false;
    await refresh();
  } catch {
    errorMessage.value = t("serp.groups.errorCreate");
  } finally {
    submitting.value = false;
  }
}

const groupColumns = computed(() => [
  { key: "name", label: t("serp.groups.columns.name"), clip: true },
  {
    key: "keywordCount",
    label: t("serp.groups.columns.keywordCount"),
    align: "right" as const,
  },
  {
    key: "avgPosition",
    label: t("serp.groups.columns.avgPosition"),
    align: "right" as const,
  },
  {
    key: "change",
    label: t("serp.groups.columns.change"),
    align: "right" as const,
  },
  {
    key: "coverage",
    label: t("serp.groups.columns.coverage"),
    align: "right" as const,
  },
  { key: "rules", label: t("serp.groups.columns.rules"), clip: true },
  /* Deleting is the only action: without it there is no column. */
  ...(can("project.write")
    ? [
        {
          key: "actions",
          label: t("serp.groups.columns.actions"),
          ariaLabel: t("serp.groups.actionsColumnAriaLabel"),
        },
      ]
    : []),
]);

/* A nested rule is stored as one JSON string, so the rules are read as a tree
   before they are put into words. */
function ruleSummary(rules: { mode: string; term: string }[]): string {
  if (rules.length === 0) return t("serp.groups.ruleSummaryNone");
  return formatKeywordGroupRuleText(t, serpGroupRuleTree(rules), []) ?? "—";
}

const groupRows = computed(() =>
  data.value.groups.map((g) => ({
    id: g.id,
    name: g.name,
    keywordCount: g.keywordCount,
    avgPosition: g.avgPosition ?? "—",
    change: g.change,
    coverage: `${g.rankedCount}/${g.keywordCount}`,
    rules: ruleSummary(g.rules),
    actions: "",
  })),
);

function rowTo(row: Record<string, unknown>) {
  return localePath(
    `/project/${projectId}/serp-tracking/keywords/groups/${row.id as string}`,
  );
}

async function onDelete(groupId: string, name: string) {
  if (!confirm(t("serp.groups.deleteConfirm", { name }))) return;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups/${encodeURIComponent(groupId)}`,
      { method: "DELETE" },
    );
    errorMessage.value = null;
    await refresh();
  } catch {
    errorMessage.value = t("serp.groups.errorDelete");
  }
}
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader :title="$t('serp.groups.title')">
      <template #actions>
        <AppCapabilityGate
          capability="project.write"
          :label="$t('serp.groups.newGroupButton')"
        >
          <RhButton @click="showForm = true">{{
            $t("serp.groups.newGroupButton")
          }}</RhButton>
        </AppCapabilityGate>
      </template>
    </RhPageHeader>
    <Dialog v-model:open="showForm">
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ $t("serp.groups.dialogTitle") }}</DialogTitle>
          <DialogDescription>
            {{ $t("serp.groups.dialogDescription") }}
          </DialogDescription>
        </DialogHeader>
        <AppTrackedKeywordGroupForm
          :submitting="submitting"
          :error-message="errorMessage"
          @submit="onSubmit"
          @cancel="showForm = false"
        />
      </DialogContent>
    </Dialog>

    <section class="mt-[26px] space-y-3.5">
      <p
        v-if="errorMessage && !showForm"
        role="alert"
        class="text-xs text-destructive"
      >
        {{ errorMessage }}
      </p>
      <RhCard v-if="listState === 'ready' && data.groups.length === 0">
        <AppEmptyState
          icon="lucide:folder"
          :title="$t('serp.groups.emptyStateTitle')"
          :description="$t('serp.groups.empty')"
        />
      </RhCard>
      <RhListTable
        v-else
        :columns="groupColumns"
        :rows="groupRows"
        :state="listState"
        :labels="listLabels"
        :empty-text="$t('serp.groups.empty')"
        :row-to="rowTo"
      >
        <template #cell-change="{ row }">
          <AppRankDeltaCell :change="row.change as NullableNumber" />
        </template>
        <template #cell-actions="{ row }">
          <!-- The row is a link: neither the click nor Enter may reach it. -->
          <Button
            variant="outline"
            size="sm"
            @click.stop="onDelete(row.id as string, row.name as string)"
            @keydown.enter.stop
            @keydown.space.stop
          >
            {{ $t("serp.groups.deleteButton") }}
          </Button>
        </template>
      </RhListTable>
    </section>
  </div>
</template>
