<script setup lang="ts">
import {
  isActiveRun,
  requestError,
  type AuditRequestError,
} from "~/utils/audit-model";
import {
  issuesView,
  pagesView,
  runSentence,
  shortDay,
} from "~/utils/audit-results";
import {
  formatCount,
  formatDateTime,
  formatTimestampDay,
} from "~/utils/detail-format";
import { sectionState } from "~/utils/section-state";
import type { AuditCheckList, AuditRunDto } from "~~/shared/types/audit";

definePageMeta({ middleware: "auth", layout: "app", title: "Site-Audit" });

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const runCuid = route.params.runCuid as string;

const overview = localePath(`/project/${projectId}/onpage/audit`);
const base = `/api/projects/${encodeURIComponent(projectId)}/audit/runs`;
const own = `${base}/${encodeURIComponent(runCuid)}`;

const { data, status, error, refresh } = await useSectionResource<AuditRunDto>(
  projectId,
  `audit/runs/${encodeURIComponent(runCuid)}`,
);
const run = computed(() => data.value);
const state = computed(() =>
  data.value ? "ready" : sectionState(status.value, null),
);
const notFound = computed(() => error.value?.statusCode === 404);
const active = computed(() => !!run.value && isActiveRun(run.value));

async function reload() {
  try {
    data.value = await $fetch<AuditRunDto>(own);
  } catch {
    // The run on screen stays; the next signal reads again.
  }
}

/* The tab and its filters live in the URL, so a link says what it shows. */
type Tab = "overview" | "issues" | "pages";
const tab = computed<Tab>(() => {
  const wanted = route.query.tab;
  if (run.value?.prunedAt) return "overview";
  return wanted === "issues" || wanted === "pages" ? wanted : "overview";
});
const tabs = computed(() => {
  const list: Array<{ key: Tab; count: number | null }> = [
    { key: "overview", count: null },
  ];
  const current = run.value;
  if (current && !current.prunedAt) {
    list.push(
      { key: "issues", count: current.summary?.findings?.total ?? null },
      { key: "pages", count: current.pagesCrawled },
    );
  }
  return list;
});

const issues = computed(() => issuesView(route.query));
const pages = computed(() => pagesView(route.query));
const openCheck = computed(() =>
  typeof route.query.check === "string" ? route.query.check : null,
);

const setQuery = (patch: Record<string, string | undefined>) =>
  router.replace({ query: { ...route.query, ...patch } });

/* The checks of the run, for the overview and the problems tab. */
const checks = ref<AuditCheckList | null>(null);
const checksFailed = ref(false);
let asked = 0;

async function loadChecks() {
  const mine = (asked += 1);
  checksFailed.value = false;
  try {
    const answer = await $fetch<AuditCheckList>(`${own}/findings`, {
      query: { sort: issues.value.byClicks ? "clicks" : "severity" },
    });
    if (mine === asked) checks.value = answer;
  } catch {
    if (mine === asked) checksFailed.value = true;
  }
}

/* Read once the run has ended, and again when the order changes. A string, so
   that other changes of the URL read nothing. */
const checksWanted = computed(() =>
  run.value && !active.value ? `ended:${issues.value.byClicks}` : "",
);
onMounted(() => {
  watch(
    checksWanted,
    (wanted) => {
      if (wanted) loadChecks();
    },
    { immediate: true },
  );
});

/* What is ticked for the export, and how much the page filters match. */
const selectedChecks = ref<string[]>([]);
const selectedPages = ref<number[]>([]);
const matchingPages = ref<number | null>(null);

const exportsPages = computed(() => tab.value === "pages");
const exportFilters = computed(() => ({
  runCuid,
  ...(exportsPages.value
    ? pages.value.filters
    : {
        ...(issues.value.severity && { severity: issues.value.severity }),
        ...(issues.value.change && { change: issues.value.change }),
      }),
}));
const exportSort = computed(() =>
  exportsPages.value && pages.value.sort
    ? { key: pages.value.sort, direction: pages.value.direction }
    : undefined,
);
const exportable = computed(
  () =>
    !!run.value &&
    !run.value.prunedAt &&
    (exportsPages.value || !!checks.value?.evaluated),
);

const busy = ref(false);
const actionError = ref<AuditRequestError | null>(null);

async function act(action: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true;
  actionError.value = null;
  try {
    await action();
  } catch (failure) {
    actionError.value = requestError(failure);
  } finally {
    busy.value = false;
  }
}

const cancel = () =>
  act(async () => {
    data.value = await $fetch<AuditRunDto>(`${own}/cancel`, {
      method: "POST",
    });
  });
const rerun = () =>
  act(async () => {
    const next = await $fetch<AuditRunDto>(`${own}/rerun`, { method: "POST" });
    await navigateTo(
      localePath(`/project/${projectId}/onpage/audit/${next.cuid}`),
    );
  });
const remove = () => {
  if (!confirm(t("audit.deleteConfirm"))) return;
  return act(async () => {
    await $fetch(own, { method: "DELETE" });
    await navigateTo(overview);
  });
};

const title = computed(() => {
  if (!run.value) return t("nav.onpage.audit");
  if (run.value.status === "queued") return t("audit.run.queuedTitle");
  if (run.value.status === "running") return t("audit.run.runningTitle");
  return t("audit.run.title", {
    date: formatTimestampDay(run.value.createdAt),
  });
});

const sentence = computed(() =>
  run.value && !active.value ? runSentence(t, run.value) : undefined,
);

showInTopbar(() => {
  const current = run.value;
  if (!current) return null;
  if (current.status === "running") {
    return {
      text: t("audit.topbar.running", {
        count: formatCount(current.pagesCrawled),
      }),
      tone: "amber",
    };
  }
  if (isActiveRun(current)) return null;
  const at = formatDateTime(current.createdAt);
  return {
    text: t("audit.topbar.run", {
      date: shortDay(current.createdAt),
      time: at.slice(-5),
    }),
    tone: "green",
  };
});

const tabCount = (count: number | null) =>
  count === null ? "" : formatCount(count);
const tabQuery = (key: Tab) => (key === "overview" ? {} : { tab: key });
const tabClass = (current: boolean) =>
  current ? "border-fg text-fg" : "border-transparent text-fg-2 hover:text-fg";
</script>

<template>
  <div class="px-4 pt-[30px] pb-14 sm:px-[34px]">
    <AppDetailState v-if="state === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="notFound"
      kind="notfound"
      :message="$t('audit.run.notFound')"
      :link-to="overview"
      :link-label="$t('audit.run.back')"
    />
    <AppDetailState
      v-else-if="!run"
      kind="error"
      :message="$t('audit.loadError')"
      @retry="refresh()"
    />

    <template v-else>
      <RhDetailHeader
        :crumbs="[
          { label: $t('nav.onpage.audit'), to: overview },
          { label: formatDateTime(run.createdAt) },
        ]"
        :title="title"
        :url="active ? run.startUrl : null"
        :description="sentence"
      >
        <template #actions>
          <RhButton
            v-if="active"
            variant="secondary"
            :disabled="busy || !!run.cancelRequestedAt"
            @click="cancel"
          >
            {{
              run.cancelRequestedAt
                ? $t("audit.run.cancelling")
                : $t("detail.common.cancel")
            }}
          </RhButton>
          <template v-else>
            <RhExportMenu
              v-if="exportable"
              :key="exportsPages ? 'pages' : 'issues'"
              :project-id="projectId"
              :table="exportsPages ? 'audit-pages' : 'audit-issues'"
              :filters="exportFilters"
              :sort="exportSort"
              :selected="exportsPages ? selectedPages : selectedChecks"
              :total="exportsPages ? matchingPages : null"
            />
            <RhButton :disabled="busy" @click="rerun">
              <Icon name="lucide:play" class="size-4" aria-hidden="true" />
              {{ $t("audit.run.rerun") }}
            </RhButton>
            <AppAuditRunMenu
              :label="$t('audit.menu.label')"
              :disabled="busy"
              @remove="remove"
            />
          </template>
        </template>
      </RhDetailHeader>

      <AppAuditRequestError
        v-if="actionError"
        class="mb-5"
        :project-id="projectId"
        :error="actionError"
      />

      <template v-if="active">
        <p class="-mt-4 mb-5 text-sm text-fg-2">
          {{ $t("audit.live.mayLeave") }}
        </p>
        <AppAuditLiveView
          :project-id="projectId"
          :run="run"
          @refresh="reload"
        />
      </template>

      <template v-else>
        <AppAuditRunNotice class="mb-5" :project-id="projectId" :run="run" />

        <nav
          class="mb-5 flex gap-5 border-b border-line text-sm"
          :aria-label="$t('audit.run.tabs.label')"
        >
          <NuxtLink
            v-for="item in tabs"
            :key="item.key"
            :to="{ query: tabQuery(item.key) }"
            class="-mb-px border-b-2 px-1 py-2.5"
            :class="tabClass(tab === item.key)"
            :aria-current="tab === item.key ? 'page' : undefined"
          >
            {{ $t(`audit.run.tabs.${item.key}`) }}
            <span class="text-fg-3">{{ tabCount(item.count) }}</span>
          </NuxtLink>
        </nav>

        <AppAuditRunOverview
          v-if="tab === 'overview'"
          :project-id="projectId"
          :run="run"
          :checks="checks"
          :failed="checksFailed"
          @retry="loadChecks"
        />
        <AppAuditIssues
          v-else-if="tab === 'issues'"
          v-model:selected="selectedChecks"
          :project-id="projectId"
          :run="run"
          :checks="checks"
          :failed="checksFailed"
          :view="issues"
          :open-check="openCheck"
          @retry="loadChecks"
          @view="setQuery"
        />
        <AppAuditPages
          v-else
          v-model:selected="selectedPages"
          :project-id="projectId"
          :run="run"
          :view="pages"
          @view="setQuery"
          @total="matchingPages = $event"
        />
      </template>
    </template>
  </div>
</template>
