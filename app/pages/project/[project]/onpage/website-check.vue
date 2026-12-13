<script setup lang="ts">
import { isActiveRun } from "~/utils/audit-model";
import { formatCount, formatTimestampDay } from "~/utils/detail-format";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import { sectionState } from "~/utils/section-state";
import type {
  AuditRunDto,
  AuditRunList,
  AuditScheduleDto,
} from "~~/shared/types/audit";
import type {
  CheckState,
  WebsiteCheckList,
  WebsiteCheckListItem,
} from "~~/shared/types/check-state";

definePageMeta({ middleware: "auth", layout: "app", title: "Website-Check" });

const route = useRoute();
const { t } = useI18n();
const localePath = useLocalePath();
const labels = useRhListLabels();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;

const [check, audits, scheduled] = await Promise.all([
  useSectionResource<WebsiteCheckList>(projectId, "website-check/list"),
  useSectionResource<AuditRunList>(projectId, "audit/runs"),
  useSectionResource<{ schedule: AuditScheduleDto | null }>(
    projectId,
    "audit/schedule",
  ),
]);

/* Data once read stays on screen while it is read again. */
const state = computed(() =>
  check.data.value ? "ready" : sectionState(check.status.value, null),
);
const run = computed(() => check.data.value?.run ?? null);
const pages = computed(() => check.data.value?.pages ?? []);
const counts = computed(() => check.data.value?.counts ?? null);

const latestRun = computed(() => audits.data.value?.runs[0] ?? null);
const activeRun = computed(
  () => audits.data.value?.runs.find(isActiveRun) ?? null,
);
const baseUrl = computed(() => audits.data.value?.defaultStartUrl ?? "");
const schedule = computed(() => scheduled.data.value?.schedule ?? null);

const drawer = ref(false);
const started = (started: AuditRunDto) =>
  navigateTo(localePath(`/project/${projectId}/onpage/audit/${started.cuid}`));
const scheduleSaved = (saved: AuditScheduleDto) => {
  scheduled.data.value = { schedule: saved };
};

const openCheck = ref<string | null>(null);

const tiles = computed(() =>
  counts.value
    ? [
        { key: "pages", light: null, value: counts.value.pages },
        ...(["red", "yellow", "green"] as const).map((light) => ({
          key: light,
          light: light as CheckState,
          value: counts.value![light],
        })),
      ]
    : [],
);

const path = (url: string) => displayProjectRelativeUrl(url, baseUrl.value);
const pageLink = (pageId: string) =>
  localePath(`/project/${projectId}/onpage/pages/${pageId}?tab=website-check`);

const columns = computed(() => [
  {
    key: "light",
    label: "",
    ariaLabel: t("websiteCheck.list.light"),
    sortable: false,
  },
  { key: "page", label: t("websiteCheck.list.page") },
  { key: "keyword", label: t("websiteCheck.list.keyword") },
  { key: "open", label: t("websiteCheck.list.open") },
  {
    key: "history",
    label: t("websiteCheck.list.history"),
    align: "right" as const,
    sortable: false,
  },
]);

const rows = computed(() =>
  pages.value.map((page) => ({
    url: page.url,
    light: page.light,
    page: path(page.url),
    keyword: page.target?.keyword ?? "",
    open: page.open.length,
    history: page.history.length,
  })),
);
const byUrl = computed(
  () => new Map(pages.value.map((page) => [page.url, page])),
);
const item = (url: unknown) => byUrl.value.get(String(url))!;

/* The phone list has no pager; it grows on request. */
const PHONE_STEP = 50;
const phoneShown = ref(PHONE_STEP);
const phonePages = computed(() => pages.value.slice(0, phoneShown.value));

/* ── Keyword suggestions ─────────────────────────────────────────────── */

const adopting = ref<string | null>(null);
const saveFailed = ref(false);

async function adopt(page: WebsiteCheckListItem) {
  if (adopting.value || !page.pageId || !page.suggestion) return;
  adopting.value = page.url;
  saveFailed.value = false;
  try {
    await $fetch(`${base}/pages/${encodeURIComponent(page.pageId)}/target`, {
      method: "PUT",
      body: { keyword: page.suggestion.keyword, place: null },
    });
    await check.refresh();
  } catch {
    saveFailed.value = true;
  } finally {
    adopting.value = null;
  }
}

const smallButton =
  "cursor-pointer rounded-md bg-raised px-2.5 py-1 text-[13px] font-medium whitespace-nowrap text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50";
</script>

<template>
  <div class="px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader
      :title="$t('websiteCheck.title')"
      :description="
        run?.startedAt
          ? $t('websiteCheck.auditOf', {
              date: formatTimestampDay(run.startedAt),
            })
          : undefined
      "
    >
      <template #actions>
        <RhButton
          :disabled="audits.status.value !== 'success'"
          @click="drawer = true"
        >
          <Icon name="lucide:play" class="size-4" aria-hidden="true" />
          {{ $t("audit.start") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <AppDetailState
      v-if="state === 'loading'"
      class="mt-[26px]"
      kind="loading"
    />
    <AppDetailState
      v-else-if="state === 'failed'"
      class="mt-[26px]"
      kind="error"
      :message="$t('websiteCheck.loadError')"
      @retry="check.refresh()"
    />

    <div v-else class="mt-[26px] grid gap-4">
      <template v-if="run && counts">
        <RhCard>
          <dl class="grid grid-cols-2 gap-y-5 md:grid-cols-4">
            <div v-for="tile in tiles" :key="tile.key" class="min-w-0">
              <dt class="flex items-center gap-2 text-[13.5px] text-fg-2">
                <AppWebsiteCheckLight
                  v-if="tile.light"
                  :state="tile.light"
                  decorative
                />
                {{ $t(`websiteCheck.kpi.${tile.key}`) }}
              </dt>
              <dd class="mt-1.5 text-[23px] leading-[1.15] font-medium text-fg">
                {{ formatCount(tile.value) }}
              </dd>
            </div>
          </dl>
        </RhCard>

        <AppWebsiteCheckStartpage :project-id="projectId" />

        <p v-if="saveFailed" class="text-sm text-red" role="alert">
          {{ $t("websiteCheck.saveError") }}
        </p>

        <RhListTable
          class="max-sm:hidden"
          :columns="columns"
          :rows="rows"
          state="ready"
          :labels="labels"
          :empty-text="$t('websiteCheck.list.empty')"
        >
          <template #cell-light="{ row }">
            <AppWebsiteCheckLight :state="item(row.url).light" />
          </template>
          <template #cell-page="{ row }">
            <NuxtLink
              v-if="item(row.url).pageId"
              :to="pageLink(item(row.url).pageId!)"
              class="rh-link font-mono text-[13px] break-all"
            >
              {{ row.page }}
            </NuxtLink>
            <span v-else class="font-mono text-[13px] break-all">
              {{ row.page }}
            </span>
          </template>
          <template #cell-keyword="{ row }">
            <template v-if="item(row.url).target">
              {{ item(row.url).target!.keyword }}
              <span v-if="item(row.url).target!.place" class="text-fg-2">
                · {{ item(row.url).target!.place }}
              </span>
            </template>
            <span
              v-else-if="item(row.url).suggestion"
              class="flex flex-wrap items-center gap-2"
            >
              <span class="text-fg-2">
                {{ item(row.url).suggestion!.keyword }}
              </span>
              <RhChip>
                {{
                  $t(
                    `websiteCheck.list.source.${item(row.url).suggestion!.source}`,
                  )
                }}
              </RhChip>
              <button
                type="button"
                :class="smallButton"
                :disabled="adopting !== null"
                @click="adopt(item(row.url))"
              >
                {{ $t("websiteCheck.list.adopt") }}
              </button>
            </span>
            <NuxtLink
              v-else-if="item(row.url).pageId"
              :to="pageLink(item(row.url).pageId!)"
              :class="smallButton"
            >
              {{ $t("websiteCheck.list.setKeyword") }}
            </NuxtLink>
            <span v-else class="text-fg-3">–</span>
          </template>
          <template #cell-open="{ row }">
            <template v-if="item(row.url).open.length">
              <button
                type="button"
                class="cursor-pointer text-left hover:underline"
                @click="openCheck = item(row.url).open[0]!"
              >
                {{ $t(`audit.checks.${item(row.url).open[0]}.title`) }}
              </button>
              <span v-if="item(row.url).open.length > 1" class="text-fg-3">
                +{{ item(row.url).open.length - 1 }}
              </span>
            </template>
            <span v-else class="text-fg-3">–</span>
          </template>
          <template #cell-history="{ row }">
            <AppWebsiteCheckDots :states="item(row.url).history" />
          </template>
        </RhListTable>

        <!-- On a phone a page is one block, without the columns. -->
        <ul class="rounded-xl bg-card px-4 shadow-card sm:hidden">
          <li
            v-for="page in phonePages"
            :key="page.url"
            class="flex gap-3 border-b border-line-soft py-3 last:border-b-0"
          >
            <AppWebsiteCheckLight :state="page.light" class="mt-1.5" />
            <div class="min-w-0">
              <NuxtLink
                v-if="page.pageId"
                :to="pageLink(page.pageId)"
                class="rh-link font-mono text-[13px] break-all"
              >
                {{ path(page.url) }}
              </NuxtLink>
              <p v-else class="font-mono text-[13px] break-all">
                {{ path(page.url) }}
              </p>
              <p class="text-[13px] text-fg-2">
                <template v-if="page.target">
                  {{ page.target.keyword }}
                  <template v-if="page.target.place">
                    · {{ page.target.place }}
                  </template>
                </template>
                <template v-else-if="page.suggestion">
                  {{
                    $t("websiteCheck.list.suggestion", {
                      keyword: page.suggestion.keyword,
                    })
                  }}
                </template>
                <template v-else>
                  {{ $t("websiteCheck.list.noKeyword") }}
                </template>
              </p>
              <button
                v-if="page.open.length"
                type="button"
                class="cursor-pointer text-left text-sm"
                @click="openCheck = page.open[0]!"
              >
                {{ $t(`audit.checks.${page.open[0]}.title`) }}
                <span v-if="page.open.length > 1" class="text-fg-3">
                  +{{ page.open.length - 1 }}
                </span>
              </button>
            </div>
          </li>
        </ul>
        <RhButton
          v-if="pages.length > phonePages.length"
          variant="secondary"
          class="justify-center sm:!hidden"
          @click="phoneShown += PHONE_STEP"
        >
          {{ $t("websiteCheck.list.more") }}
        </RhButton>
      </template>

      <template v-else>
        <RhCard>
          <h2 class="text-[15px] font-medium text-fg">
            {{ $t("websiteCheck.empty.title") }}
          </h2>
          <RhButton
            class="mt-4"
            :disabled="audits.status.value !== 'success'"
            @click="drawer = true"
          >
            <Icon name="lucide:play" class="size-4" aria-hidden="true" />
            {{ $t("audit.start") }}
          </RhButton>
        </RhCard>
        <AppWebsiteCheckStartpage :project-id="projectId" />
      </template>
    </div>

    <AppAuditStartDrawer
      v-model:open="drawer"
      :project-id="projectId"
      :render-available="audits.data.value?.renderAvailable ?? false"
      :default-start-url="baseUrl"
      :schedule="schedule"
      :last-options="latestRun?.options ?? null"
      :active-run-id="activeRun?.cuid ?? null"
      @started="started"
      @schedule-saved="scheduleSaved"
    />
    <AppWebsiteCheckHistorySheet
      v-model:check-id="openCheck"
      :project-id="projectId"
      :base-url="baseUrl"
    />
  </div>
</template>
