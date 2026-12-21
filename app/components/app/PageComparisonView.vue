<script setup lang="ts">
import { usePageComparison } from "~/composables/usePageComparison";
import { buildColumns } from "~~/shared/utils/page-comparison-columns";
import {
  classifyStartError,
  startErrorText,
  type StartError,
} from "~/utils/page-comparison-errors";
import type { PickerInitial } from "~/utils/page-comparison-picker";
import type {
  PageComparisonDto,
  PageComparisonListItemDto,
} from "~~/shared/types/page-comparison";

/* The comparison page of one tracked keyword: header, the heads of the pages,
   and every section, or the one state that stands in for them. */
const props = defineProps<{ projectId: string; trackedId: string }>();

const { t } = useI18n();
const localePath = useLocalePath();
const names = useMarketNames();
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const pc = usePageComparison(props.projectId, props.trackedId);
const { list, selectedId, isLatest, comparison, state } = pc;

const base = `/api/projects/${encodeURIComponent(props.projectId)}`;
const listUrl = `${base}/tracked-keywords/${encodeURIComponent(props.trackedId)}/page-comparisons`;

/* Without an analysis the market and the keyword come from the keyword. */
type KeywordFacts = {
  keyword: string;
  device: string;
  locationCode: number;
  languageCode: string;
};
const keywordFacts = useAsyncData<KeywordFacts | null>(
  `page-comparison-keyword:${props.projectId}:${props.trackedId}`,
  async () => {
    try {
      return await $fetch<KeywordFacts>(
        `${base}/tracked-keywords/${encodeURIComponent(props.trackedId)}`,
        { headers },
      );
    } catch {
      return null;
    }
  },
  { server: false, lazy: true, default: () => null },
);

/** The shown analysis, when it has a body. */
const cmp = computed<PageComparisonDto | null>(() =>
  state.value === "running" ||
  state.value === "ready" ||
  state.value === "failed"
    ? comparison.value
    : null,
);
const facts = computed<KeywordFacts | null>(
  () => cmp.value ?? comparison.value ?? keywordFacts.data.value ?? null,
);
const keyword = computed(() => facts.value?.keyword ?? "");
const placeLabel = computed(() => {
  const row = facts.value;
  if (!row) return "";
  const device = t(
    row.device === "mobile" ? "serp.device.mobile" : "serp.device.desktop",
  );
  return `${device} · ${names.market(row.locationCode, row.languageCode)}`;
});

const marketLabel = computed(() =>
  cmp.value ? names.market(cmp.value.locationCode, cmp.value.languageCode) : "",
);

const crumbs = computed(() => [
  {
    label: t("serp.overview.title"),
    to: localePath(`/project/${props.projectId}/serp-tracking`),
  },
  {
    label: t("detail.keyword.crumbKeywords"),
    to: localePath(`/project/${props.projectId}/serp-tracking/keywords`),
  },
  ...(keyword.value
    ? [
        {
          label: keyword.value,
          to: localePath(
            `/project/${props.projectId}/serp-tracking/rankings/${encodeURIComponent(props.trackedId)}`,
          ),
        },
      ]
    : []),
]);

const columns = computed(() =>
  cmp.value ? buildColumns(cmp.value, t as never) : [],
);

/* The urls of the shown analysis: where "Neu analysieren" starts from. */
const currentUrls = computed<PickerInitial | null>(() => {
  const own = cmp.value?.pages.find((page) => page.slot === 0);
  if (!cmp.value || !own) return null;
  return {
    ownUrl: own.url,
    rivalUrls: cmp.value.pages
      .filter((page) => page.slot !== 0)
      .map((page) => page.url),
  };
});

/* ---- Starting an analysis from this page ---- */
const starting = ref(false);
const startError = ref<StartError | null>(null);
const startErrorLine = computed(() =>
  startError.value ? startErrorText(startError.value) : null,
);

async function showNewest() {
  await pc.select(null);
  await pc.reload();
}
async function showRunning(id: string | null) {
  if (id) await pc.select(id);
  else await pc.reload();
}

async function rerun() {
  const body = currentUrls.value;
  if (!body || starting.value) return;
  starting.value = true;
  startError.value = null;
  try {
    await $fetch<PageComparisonListItemDto>(listUrl, {
      method: "POST",
      body,
      headers,
    });
    await showNewest();
  } catch (error) {
    const failure = classifyStartError(error);
    if (failure.kind === "running") await showRunning(failure.comparisonId);
    else startError.value = failure;
  } finally {
    starting.value = false;
  }
}

/* ---- The picker ---- */
const pickerOpen = ref(false);
const pickerInitial = ref<PickerInitial | undefined>(undefined);

function openPicker(initial?: PickerInitial) {
  pickerInitial.value = initial;
  pickerOpen.value = true;
}
/* The page that could not be read stays out of the new choice. */
function chooseOtherPage(slot: number, problemUrl: string) {
  const current = currentUrls.value;
  if (!current) return openPicker();
  if (slot === 0) {
    openPicker({
      ownUrl: null,
      avoidOwnUrl: problemUrl,
      rivalUrls: current.rivalUrls,
    });
    return;
  }
  openPicker({
    ownUrl: current.ownUrl,
    rivalUrls: current.rivalUrls.filter((url) => url !== problemUrl),
  });
}

const running = computed(() => state.value === "running");
const ownUrl = computed(() => currentUrls.value?.ownUrl ?? "");
</script>

<template>
  <AppDetailPage>
    <RhDetailHeader :crumbs="crumbs" :title="t('pageComparison.title')">
      <template v-if="placeLabel" #chips>
        <RhChip class="max-w-full">
          <span class="truncate">{{ placeLabel }}</span>
        </RhChip>
      </template>
      <template #actions>
        <template v-if="state === 'empty'">
          <AppCapabilityGate
            capability="project.spend"
            :label="t('pageComparison.compare')"
          >
            <RhButton @click="openPicker()">
              {{ t("pageComparison.compare") }}
            </RhButton>
          </AppCapabilityGate>
        </template>
        <template v-else-if="running">
          <RhButton disabled>{{ t("pageComparison.runningButton") }}</RhButton>
        </template>
        <template v-else-if="cmp">
          <AppPageComparisonAnalysisSelect
            :list="list"
            :selected-id="selectedId"
            @select="pc.select($event)"
          />
          <AppCapabilityGate
            capability="project.spend"
            :label="t('pageComparison.changePages')"
          >
            <RhButton
              variant="secondary"
              @click="openPicker(currentUrls ?? undefined)"
            >
              {{ t("pageComparison.changePages") }}
            </RhButton>
          </AppCapabilityGate>
          <AppCapabilityGate
            capability="project.spend"
            :label="t('pageComparison.rerun')"
          >
            <RhButton :disabled="starting" @click="rerun">
              {{ t("pageComparison.rerun") }}
            </RhButton>
          </AppCapabilityGate>
          <AppPageComparisonAgentMenu
            :project-id="projectId"
            :cmp="cmp"
            :positions="
              pc.positionsState.value === 'ready' ? pc.positions.value : null
            "
            :load-all="pc.loadAllTerms"
            :market="marketLabel"
          />
        </template>
      </template>
    </RhDetailHeader>

    <p
      v-if="startErrorLine"
      role="alert"
      class="-mt-4 mb-4 text-right text-sm break-words text-red"
    >
      {{ t(startErrorLine.key, startErrorLine.params ?? {}) }}
    </p>

    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="state === 'error'"
      kind="error"
      @retry="pc.reload()"
    />

    <template v-else-if="cmp">
      <AppPageComparisonStateBars
        :cmp="cmp"
        place="above"
        :is-latest="isLatest"
        @latest="showNewest"
      />
      <AppPageComparisonHeads :columns="columns" :running="running" />
      <AppPageComparisonStateBars
        :cmp="cmp"
        place="below"
        :is-latest="isLatest"
        :pending="starting"
        @retry="rerun"
        @other-page="chooseOtherPage"
      />

      <template v-if="running">
        <AppPageComparisonCard
          id="abstaende"
          :title="t('pageComparison.sections.gaps')"
        >
          <div class="space-y-3.5 py-5" role="status">
            <span class="sr-only">{{ t("detail.common.loading") }}</span>
            <span
              v-for="width in ['w-5/6', 'w-2/3', 'w-5/6', 'w-1/2']"
              :key="width"
              class="block h-3.5 animate-pulse rounded bg-raised"
              :class="width"
              aria-hidden="true"
            />
          </div>
        </AppPageComparisonCard>
        <AppPageComparisonPositionChart
          :history="pc.positions.value"
          :state="pc.positionsState.value"
          :pages="cmp.pages"
          @retry="pc.reloadPositions()"
        />
      </template>

      <template v-else-if="cmp.status !== 'failed'">
        <AppPageComparisonScore :cmp="cmp" />
        <AppPageComparisonGaps
          :cmp="cmp"
          :project-id="projectId"
          :own-url="ownUrl"
          :keyword="cmp.keyword"
        />
        <AppPageComparisonPositionChart
          :history="pc.positions.value"
          :state="pc.positionsState.value"
          :pages="cmp.pages"
          @retry="pc.reloadPositions()"
        />
        <AppPageComparisonSearch :cmp="cmp" />
        <AppPageComparisonContent :cmp="cmp" />
        <AppPageComparisonHeadings :cmp="cmp" />
        <AppPageComparisonTerms :cmp="cmp" :load-all="pc.loadAllTerms" />
        <AppPageComparisonLighthouse :cmp="cmp" />
        <AppPageComparisonTrust :cmp="cmp" />
        <AppPageComparisonLinks
          :cmp="cmp"
          :project-id="projectId"
          @reload="pc.reload()"
        />
      </template>
    </template>

    <AppPageComparisonPicker
      v-model:open="pickerOpen"
      :project-id="projectId"
      :tracked-id="trackedId"
      :initial="pickerInitial"
      @started="showNewest"
      @running="showRunning"
    />
  </AppDetailPage>
</template>
