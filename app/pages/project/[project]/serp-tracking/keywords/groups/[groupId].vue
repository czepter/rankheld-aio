<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";
import type { RhKpiItem } from "~/utils/rh-types";
import {
  DETAIL_SPLIT_CLASS,
  formatAveragePosition,
  formatCount,
} from "~/utils/detail-format";
import { groupSaveErrorKey } from "~/utils/group-detail-model";
import { countRuleRows, ruleRows } from "~/utils/rule-rows";
import { summarizeSerpGroup } from "~/utils/serp-group-summary";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { toKeywordGroupRuleNodes } from "~~/shared/utils/keyword-group-match";

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Gruppe" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const groupPath = `${base}/tracked-keyword-groups/${encodeURIComponent(groupId)}`;

// Without the cookie a direct or refresh load answers 401 on the server.
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

/* No default: a failed request must not read as an empty group. */
const detailRequest = useAsyncData(
  `tracked-keyword-group:${projectId}:${groupId}`,
  () =>
    $fetch<{ id: string; name: string; keywords: TrackedKeywordDto[] }>(
      groupPath,
      { headers },
    ),
);
/* The rules come with the list of all groups. */
const groupsRequest = useAsyncData(
  `tracked-keyword-groups-rules:${projectId}`,
  () =>
    $fetch<{
      groups: Array<{
        id: string;
        name: string;
        rules: Array<{ mode: string; term: string }>;
      }>;
    }>(`${base}/tracked-keyword-groups`, { headers }),
);
await Promise.all([detailRequest, groupsRequest]);

const data = computed(() => detailRequest.data.value ?? null);
const keywords = computed(() => data.value?.keywords ?? []);

const state = computed(() => {
  if (data.value) return "ready";
  const error = detailRequest.error.value as { statusCode?: number } | null;
  if (error) return error.statusCode === 404 ? "notfound" : "error";
  return "loading";
});
const busy = computed(
  () => state.value === "ready" && detailRequest.status.value === "pending",
);

const title = computed(
  () =>
    data.value?.name ??
    t(
      state.value === "notfound"
        ? "detail.group.notFoundTitle"
        : "detail.group.title",
    ),
);
useHead({ title: () => title.value });

const listPath = localePath(
  `/project/${projectId}/serp-tracking/keywords/groups`,
);
const crumbs = computed(() => [
  {
    label: t("serp.overview.title"),
    to: localePath(`/project/${projectId}/serp-tracking`),
  },
  { label: t("detail.serpGroup.crumbGroups"), to: listPath },
]);

/* Null until the rules are known; editing then would overwrite them. */
const ruleTree = computed(() => {
  const listed = groupsRequest.data.value?.groups.find(
    (group) => group.id === groupId,
  );
  return listed
    ? toKeywordGroupRuleNodes(
        listed.rules.map((rule) => ({
          ...rule,
          normalizedTerm: normalizeProjectKeywordQuery(rule.term),
        })),
      )
    : null;
});
const rules = computed(() => ruleRows(ruleTree.value ?? []));

const kpis = computed<RhKpiItem[]>(() => {
  if (keywords.value.length === 0) return [];
  const sum = summarizeSerpGroup(keywords.value);
  const item = (key: string, value: string) => ({
    key,
    label: t(`detail.serpGroup.kpi.${key}`),
    value,
  });
  const items: RhKpiItem[] = [
    item("keywords", formatCount(sum.count)),
    item("ranking", formatCount(sum.ranking)),
  ];
  if (sum.avgPosition !== null) {
    items.push(item("avgPosition", formatAveragePosition(sum.avgPosition)));
  }
  items.push(
    item("top3", formatCount(sum.top3)),
    item("top10", formatCount(sum.top10)),
  );
  if (sum.volume !== null) {
    items.push(item("volume", formatCount(sum.volume)));
  }
  return items;
});

/* ── Editing ─────────────────────────────────────────────────────────── */

const refreshAll = () =>
  Promise.all([detailRequest.refresh(), groupsRequest.refresh()]);

const removing = ref<string | null>(null);
const removeError = ref(false);

async function removeFromGroup(keywordId: string) {
  removing.value = keywordId;
  removeError.value = false;
  try {
    await $fetch(`${base}/tracked-keywords/${encodeURIComponent(keywordId)}`, {
      method: "PATCH",
      body: { groupId: null },
    });
    await detailRequest.refresh();
  } catch {
    removeError.value = true;
  } finally {
    removing.value = null;
  }
}

const drawerOpen = ref(false);
const submitting = ref(false);
const formError = ref<string | null>(null);

const openForm = () => {
  if (!ruleTree.value) return;
  formError.value = null;
  drawerOpen.value = true;
};

async function saveGroup(payload: {
  name: string;
  rules: KeywordGroupRuleInput[];
}) {
  submitting.value = true;
  formError.value = null;
  try {
    const path: string = groupPath;
    await $fetch(path, {
      method: "PATCH",
      body: { name: payload.name, rules: payload.rules },
    });
    drawerOpen.value = false;
    await refreshAll();
  } catch (error) {
    formError.value = t(groupSaveErrorKey(error));
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppDetailPage :busy="busy">
    <RhDetailHeader :crumbs="crumbs" :title="title">
      <template v-if="data" #chips>
        <RhChip>
          <b class="font-medium text-fg">{{ formatCount(keywords.length) }}</b>
          {{ $t("detail.serpGroup.keywords", keywords.length) }}
        </RhChip>
        <RhChip v-if="ruleTree">
          {{
            rules.length > 0
              ? $t(
                  "detail.group.chips.ruleBased",
                  { count: countRuleRows(rules) },
                  countRuleRows(rules),
                )
              : $t("detail.group.chips.manual")
          }}
        </RhChip>
      </template>
      <template v-if="data && ruleTree" #actions>
        <RhButton variant="secondary" @click="openForm">
          <Icon name="lucide:filter" class="size-4" aria-hidden="true" />
          {{ $t("detail.rules.editTitle") }}
        </RhButton>
      </template>
    </RhDetailHeader>

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="refreshAll"
    />
    <AppDetailState
      v-else-if="state === 'notfound'"
      kind="notfound"
      :message="$t('detail.group.notFound')"
      :link-to="listPath"
      :link-label="$t('detail.group.backToList')"
    />
    <template v-else-if="data">
      <AppDetailRuleDrawer v-model:open="drawerOpen">
        <AppTrackedKeywordGroupForm
          v-if="ruleTree"
          variant="drawer"
          :initial="{ name: data.name, ruleTree }"
          :submitting="submitting"
          :error-message="formError"
          @submit="saveGroup"
          @cancel="drawerOpen = false"
        />
      </AppDetailRuleDrawer>

      <RhDetailKpiStrip :items="kpis" />

      <div :class="DETAIL_SPLIT_CLASS">
        <section class="min-w-0">
          <h2 class="mb-1.5 text-[17px] font-medium text-fg">
            {{ $t("detail.serpGroup.tableTitle") }}
          </h2>
          <p v-if="removeError" role="alert" class="py-2 text-sm text-red">
            {{ $t("detail.serpGroup.removeError") }}
          </p>
          <AppDetailState
            v-if="keywords.length === 0"
            kind="empty"
            compact
            :message="$t('serp.groups.detail.emptyStateTitle')"
          >
            <RhButton
              v-if="ruleTree"
              variant="secondary"
              class="mt-3"
              @click="openForm"
            >
              {{ $t("detail.rules.editTitle") }}
            </RhButton>
          </AppDetailState>
          <AppSerpGroupKeywordTable
            v-else
            :project-id="projectId"
            :keywords="keywords"
            :removing="removing"
            @remove="removeFromGroup"
          />
        </section>

        <div class="min-w-0 space-y-[34px]">
          <AppDetailRules
            v-if="ruleTree"
            :rows="rules"
            :hint="$t('detail.serpGroup.hint')"
            @edit="openForm"
          />
          <AppDetailState
            v-else-if="groupsRequest.status.value === 'pending'"
            kind="loading"
            compact
          />
          <AppDetailState
            v-else
            kind="error"
            compact
            :message="$t('detail.serpGroup.rulesError')"
            @retry="groupsRequest.refresh()"
          />
          <AppSerpGroupFrequency
            :project-id="projectId"
            :keyword-ids="keywords.map((keyword) => keyword.id)"
            @applied="detailRequest.refresh()"
          />
          <AppDetailDeleteGroup
            :name="data.name"
            :endpoint="groupPath"
            :back-to="listPath"
          />
        </div>
      </div>
    </template>
  </AppDetailPage>
</template>
