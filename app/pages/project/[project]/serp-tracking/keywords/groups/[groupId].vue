<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";
import type { RhKpiItem } from "~/utils/rh-types";
import {
  DETAIL_SPLIT_CLASS,
  formatAveragePosition,
  formatCount,
} from "~~/shared/utils/detail-format";
import { groupSaveErrorKey } from "~/utils/group-detail-model";
import { countRuleRows, ruleRows } from "~/utils/rule-rows";
import { serpGroupRuleTree } from "~/utils/serp-group-rule-tree";
import { summarizeSerpGroup } from "~/utils/serp-group-summary";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "pageTitles.serpGroup",
});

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
  return listed ? serpGroupRuleTree(listed.rules) : null;
});
const rules = computed(() => ruleRows(ruleTree.value ?? []));

const kpis = computed<RhKpiItem[]>(() => {
  if (keywords.value.length === 0) return [];
  const sum = summarizeSerpGroup(keywords.value);
  /* The meter is the share of the group's keywords. */
  const item = (key: string, value: string, of?: number): RhKpiItem => ({
    key,
    label: t(`detail.serpGroup.kpi.${key}`),
    value,
    ...(of === undefined ? {} : { meter: (of / sum.count) * 100 }),
  });
  const items: RhKpiItem[] = [
    item("keywords", formatCount(sum.count)),
    item("ranking", formatCount(sum.ranking), sum.ranking),
  ];
  if (sum.avgPosition !== null) {
    items.push(item("avgPosition", formatAveragePosition(sum.avgPosition)));
  }
  items.push(
    item("top3", formatCount(sum.top3), sum.top3),
    item("top10", formatCount(sum.top10), sum.top10),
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

const { drawerOpen, submitting, formError, openDrawer, saveRules } =
  useRuleDrawer({
    reload: refreshAll,
    errorText: (error) => t(groupSaveErrorKey(error)),
  });

const openForm = () => {
  if (ruleTree.value) openDrawer();
};

const saveGroup = (payload: {
  name: string;
  rules: KeywordGroupRuleInput[];
}) => {
  const path: string = groupPath;
  return saveRules(() =>
    $fetch(path, {
      method: "PATCH",
      body: { name: payload.name, rules: payload.rules },
    }),
  );
};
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
      <template v-if="data" #actions>
        <AppCapabilityGate
          v-if="ruleTree"
          capability="project.write"
          :label="$t('detail.rules.editTitle')"
        >
          <RhButton variant="secondary" @click="openForm">
            <Icon name="lucide:filter" class="size-4" aria-hidden="true" />
            {{ $t("detail.rules.editTitle") }}
          </RhButton>
        </AppCapabilityGate>
        <AppShareButton
          :project-id="projectId"
          view="serp_group"
          :target-id="groupId"
        />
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
      <AppCapabilityGate capability="project.write">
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
      </AppCapabilityGate>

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
            <AppCapabilityGate capability="project.write">
              <RhButton
                v-if="ruleTree"
                variant="secondary"
                class="mt-3"
                @click="openForm"
              >
                {{ $t("detail.rules.editTitle") }}
              </RhButton>
            </AppCapabilityGate>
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
          <AppDetailRules v-if="ruleTree" :rows="rules" @edit="openForm" />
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
          <AppCapabilityGate
            capability="project.spend"
            :label="$t('serp.groupDetail.setFrequencyLabel')"
          >
            <AppSerpGroupFrequency
              :project-id="projectId"
              :keywords="keywords"
              @applied="detailRequest.refresh()"
            />
          </AppCapabilityGate>
          <AppCapabilityGate capability="project.write">
            <AppDetailDeleteGroup
              :name="data.name"
              :endpoint="groupPath"
              :back-to="listPath"
            />
          </AppCapabilityGate>
        </div>
      </div>
    </template>
  </AppDetailPage>
</template>
