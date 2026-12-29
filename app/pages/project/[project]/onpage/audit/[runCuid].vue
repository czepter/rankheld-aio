<script setup lang="ts">
import {
  isActiveRun,
  requestError,
  type AuditRequestError,
} from "~/utils/audit-model";
import type { AuditLighthouseData } from "~/utils/audit-lighthouse";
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
} from "~~/shared/utils/detail-format";
import { sectionState } from "~/utils/section-state";
import type { AuditCheckList, AuditRunDto } from "~~/shared/types/audit";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.onpage.audit",
});

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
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
type Tab = "overview" | "issues" | "pages" | "performance";
const tab = computed<Tab>(() => {
  const wanted = route.query.tab;
  if (run.value?.prunedAt) return "overview";
  return wanted === "issues" || wanted === "pages" || wanted === "performance"
    ? wanted
    : "overview";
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
      {
        key: "performance",
        count: lighthouse.data.value?.pages.length || null,
      },
    );
  }
  return list;
});

/* Lighthouse runs on after the crawl has ended and reports as it goes. */
const lighthouse = useAsyncData(
  `audit-lighthouse:${runCuid}`,
  () => $fetch<AuditLighthouseData>(`${own}/lighthouse`),
  { server: false, lazy: true },
);
const { events } = useProjectEvents(projectId);
watch(
  () => events.value.at(-1),
  (latest) => {
    if (
      latest?.type === "audit-lighthouse-progress" &&
      latest.metadata.run_cuid === runCuid
    ) {
      void lighthouse.refresh();
    }
  },
);
watch(active, (running) => {
  if (!running) void lighthouse.refresh();
});
const measuredSuffix = computed(() => {
  const count = lighthouse.data.value?.pages.length;
  return count
    ? t("auditLighthouse.measuredSuffix", { n: formatCount(count) })
    : null;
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

/* The same run again, this time with Lighthouse. */
const startWithLighthouse = () =>
  act(async () => {
    const next = await $fetch<AuditRunDto>(base, {
      method: "POST",
      body: { ...run.value!.options, lighthouse: "auto" },
    });
    await navigateTo(
      localePath(`/project/${projectId}/onpage/audit/${next.cuid}`),
    );
  });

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

const sentence = computed(() => {
  if (!run.value || active.value) return undefined;
  const text = runSentence(t, run.value, locale.value);
  return measuredSuffix.value
    ? `${text.replace(/\.$/, "")}, ${measuredSuffix.value}`
    : text;
});

showInTopbar(() => {
  const current = run.value;
  if (!current) return null;
  if (current.status === "running") {
    return {
      text: t(
        "audit.topbar.running",
        { count: formatCount(current.pagesCrawled) },
        current.pagesCrawled,
      ),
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

const exportUrl = `${own}/lighthouse/export`;

const tabCount = (count: number | null) =>
  count === null ? "" : formatCount(count);
const tabQuery = (key: Tab) => (key === "overview" ? {} : { tab: key });
const tabClass = (current: boolean) =>
  current ? "border-fg text-fg" : "border-transparent text-fg-2 hover:text-fg";

const tabNav = ref<HTMLElement | null>(null);
const canScrollTabsRight = ref(false);
let tabResizeObserver: ResizeObserver | null = null;

function updateTabScrollHint() {
  const el = tabNav.value;
  if (!el) {
    canScrollTabsRight.value = false;
    return;
  }
  canScrollTabsRight.value =
    el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
}

onMounted(() => {
  updateTabScrollHint();
  if (typeof ResizeObserver !== "undefined" && tabNav.value) {
    tabResizeObserver = new ResizeObserver(updateTabScrollHint);
    tabResizeObserver.observe(tabNav.value);
  }
});

watch(
  tabs,
  () => {
    void nextTick(updateTabScrollHint);
  },
  { deep: true },
);

onBeforeUnmount(() => {
  tabResizeObserver?.disconnect();
  tabResizeObserver = null;
});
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
          <AppCapabilityGate
            v-if="active"
            capability="project.write"
            :label="$t('detail.common.cancel')"
          >
            <RhButton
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
          </AppCapabilityGate>
          <template v-else>
            <DropdownMenu
              v-if="
                tab === 'performance' && lighthouse.data.value?.summary.done
              "
            >
              <DropdownMenuTrigger as-child>
                <RhButton variant="secondary">
                  <Icon
                    name="lucide:download"
                    class="size-4"
                    aria-hidden="true"
                  />
                  {{ $t("lighthouse.export") }}
                </RhButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="min-w-[280px]">
                <DropdownMenuLabel class="text-[12.5px] font-normal text-fg-2">
                  {{ $t("auditLighthouse.tab") }}
                </DropdownMenuLabel>
                <DropdownMenuItem as-child>
                  <a :href="exportUrl" download>
                    {{ $t("auditLighthouse.exportAllFindings") }}
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem as-child class="gap-4">
                  <a :href="`${exportUrl}?payload=true`" download>
                    <span class="flex-1">
                      {{ $t("auditLighthouse.exportFull") }}
                    </span>
                    <span class="text-fg-2">
                      {{ $t("auditLighthouse.large") }}
                    </span>
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <RhExportMenu
              v-else-if="exportable && tab !== 'performance'"
              :key="exportsPages ? 'pages' : 'issues'"
              :project-id="projectId"
              :table="exportsPages ? 'audit-pages' : 'audit-issues'"
              :filters="exportFilters"
              :sort="exportSort"
              :selected="exportsPages ? selectedPages : selectedChecks"
              :total="exportsPages ? matchingPages : null"
            />
            <AppCapabilityGate
              capability="project.write"
              :label="$t('audit.run.rerun')"
            >
              <RhButton :disabled="busy" @click="rerun">
                <Icon name="lucide:play" class="size-4" aria-hidden="true" />
                {{ $t("audit.run.rerun") }}
              </RhButton>
            </AppCapabilityGate>
            <AppCapabilityGate capability="project.write">
              <AppAuditRunMenu
                :label="$t('audit.menu.label')"
                :disabled="busy"
                @remove="remove"
              />
            </AppCapabilityGate>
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

        <div class="relative mb-5">
          <nav
            ref="tabNav"
            class="flex gap-2.5 overflow-x-auto text-[13px] shadow-[inset_0_-1px_0_var(--color-line)] sm:gap-5 sm:text-sm"
            :aria-label="$t('audit.run.tabs.label')"
            @scroll="updateTabScrollHint"
          >
            <NuxtLink
              v-for="item in tabs"
              :key="item.key"
              :to="{ query: tabQuery(item.key) }"
              class="border-b-2 px-0.5 py-2.5 whitespace-nowrap sm:px-1"
              :class="tabClass(tab === item.key)"
              :aria-current="tab === item.key ? 'page' : undefined"
            >
              {{
                item.key === "performance"
                  ? $t("auditLighthouse.tab")
                  : $t(`audit.run.tabs.${item.key}`)
              }}
              <span class="text-fg-2">{{ tabCount(item.count) }}</span>
            </NuxtLink>
          </nav>
          <span
            v-if="canScrollTabsRight"
            aria-hidden="true"
            data-tab-scroll-hint
            class="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-bg to-transparent sm:hidden"
          />
        </div>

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
          v-else-if="tab === 'pages'"
          v-model:selected="selectedPages"
          :project-id="projectId"
          :run="run"
          :view="pages"
          @view="setQuery"
          @total="matchingPages = $event"
        />
        <AppAuditLighthouse
          v-else
          :data="lighthouse.data.value ?? null"
          :failed="Boolean(lighthouse.error.value)"
          :export-url="exportUrl"
          :busy="busy"
          @retry="lighthouse.refresh()"
          @start="startWithLighthouse"
        />
      </template>
    </template>
  </div>
</template>
