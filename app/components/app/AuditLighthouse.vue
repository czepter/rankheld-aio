<script setup lang="ts">
import {
  auditFindings,
  auditTotals,
  findingCount,
  type AuditFinding,
  type AuditFindingPage,
  type AuditLighthouseData,
  type AuditLighthousePage,
  type AuditMeasurement,
  type DeviceReach,
} from "~/utils/audit-lighthouse";
import { formatCount, urlPath } from "~~/shared/utils/detail-format";
import {
  countByCategory,
  deviceFindings,
  failureReason,
  formatBytes,
  formatLighthouseDuration,
  formatMetric,
  formatSaving,
  isTimeout,
  plainDescription,
  RATING_TONE,
  scoreRating,
} from "~~/shared/utils/lighthouse";
import {
  LIGHTHOUSE_CATEGORIES,
  LIGHTHOUSE_DEVICES,
  type LighthouseCategory,
  type LighthouseDevice,
  type LighthouseFailedAudit,
} from "~~/shared/types/lighthouse";

/* The Performance tab of an audit run. */
const props = defineProps<{
  data: AuditLighthouseData | null;
  failed: boolean;
  /** The run's Lighthouse export route. */
  exportUrl: string;
  /** A new run is being started. */
  busy: boolean;
}>();

defineEmits<{ retry: []; start: [] }>();

const { t } = useI18n();

const totals = computed(() => (props.data ? auditTotals(props.data) : null));

const kpis = computed(() => {
  const data = props.data;
  const sum = totals.value;
  if (!data || !sum) return [];
  const average = (device: LighthouseDevice) => {
    const score = data.summary.averageScore[device];
    return score === null ? "–" : String(score);
  };
  const pagesNote = (n: number) => t("auditLighthouse.pages", { n }, n);
  const timeouts =
    data.failures.length > 0 &&
    data.failures.every((item) => isTimeout(item.errorMessage ?? ""));
  return [
    {
      key: "measured",
      label: t("auditLighthouse.measuredPages"),
      value: t("auditLighthouse.ofTotal", {
        done: sum.measuredPages,
        total: sum.pages,
      }),
      change: null,
      tone: "neutral" as const,
      note:
        sum.openPages > 0
          ? t("auditLighthouse.open", { n: sum.openPages })
          : undefined,
    },
    {
      key: "mobile",
      label: t("auditLighthouse.averageMobile"),
      value: average("mobile"),
      change: null,
      tone: "neutral" as const,
      note: pagesNote(sum.mobileDone),
    },
    {
      key: "desktop",
      label: t("auditLighthouse.averageDesktop"),
      value: average("desktop"),
      change: null,
      tone: "neutral" as const,
      note: pagesNote(sum.desktopDone),
    },
    {
      key: "lcp",
      label: t("auditLighthouse.averageLcp"),
      value: sum.lcp === null ? "–" : formatMetric("lcp", sum.lcp),
      change: null,
      tone: "neutral" as const,
      note:
        sum.tbt === null
          ? undefined
          : t("auditLighthouse.averageTbt", {
              value: formatMetric("tbt", sum.tbt),
            }),
    },
    {
      key: "failed",
      label: t("auditLighthouse.failed"),
      value: formatCount(data.summary.failed),
      change:
        data.summary.failed === 0
          ? null
          : timeouts
            ? t("lighthouse.timeout")
            : t("lighthouse.failed"),
      tone: "worse" as const,
    },
  ];
});

const view = ref("findings");
const views = computed(() => [
  { value: "findings", label: t("auditLighthouse.byFinding") },
  { value: "pages", label: t("auditLighthouse.byPage") },
]);

const findings = computed(() => auditFindings(props.data?.pages ?? []));

/* ── Per finding ─────────────────────────────────────────────────────── */

const openFindings = ref<string[]>([]);
const allPagesOf = ref<string[]>([]);
const openPages = ref<number[]>([]);
const flip = <T,>(list: T[], value: T) =>
  list.includes(value)
    ? list.filter((other) => other !== value)
    : [...list, value];

const PAGES_SHOWN = 4;
const shownPages = (finding: AuditFinding) =>
  allPagesOf.value.includes(finding.id)
    ? finding.pages
    : finding.pages.slice(0, PAGES_SHOWN);

const about = (value: string) => t("lighthouse.about", { value });

const averageSaving = (reach: DeviceReach) => {
  if (reach.savingsMs) return about(formatLighthouseDuration(reach.savingsMs));
  if (reach.savingsBytes) return about(formatBytes(reach.savingsBytes));
  return "–";
};

const reachText = (reach: DeviceReach) =>
  reach.total === 0
    ? t("lighthouse.unavailable")
    : t("auditLighthouse.ofTotal", {
        done: reach.affected,
        total: reach.total,
      });

function pageSaving(audit: AuditFindingPage[LighthouseDevice]) {
  if (audit === "unavailable") return t("lighthouse.unavailable");
  if (!audit) return "–";
  const saving = formatSaving(audit);
  return saving ? about(saving) : t("lighthouse.finding");
}

/* ── Per page ────────────────────────────────────────────────────────── */

const device = ref<LighthouseDevice>("mobile");
const pickDevice = (value: string) => {
  device.value = value as LighthouseDevice;
};
const deviceOptions = computed(() =>
  LIGHTHOUSE_DEVICES.map((value) => ({
    value,
    label: t(`lighthouse.device.${value}`),
  })),
);

const category = ref<"all" | LighthouseCategory>("all");
const pickCategory = (value: string) => {
  category.value = value as "all" | LighthouseCategory;
};

const auditsOf = (page: AuditLighthousePage): LighthouseFailedAudit[] =>
  deviceFindings(device.value, page[device.value]?.failedAudits);

const categoryOptions = (page: AuditLighthousePage) => {
  const audits = auditsOf(page);
  const counts = countByCategory(audits);
  return [
    { value: "all", label: t("lighthouse.all"), count: String(audits.length) },
    ...LIGHTHOUSE_CATEGORIES.map((key) => ({
      value: key,
      label: t(`lighthouse.categories.${key}`),
      count: String(counts[key]),
    })),
  ];
};

const groupsOf = (page: AuditLighthousePage) => {
  const audits = auditsOf(page);
  return LIGHTHOUSE_CATEGORIES.filter(
    (key) => category.value === "all" || category.value === key,
  )
    .map((key) => ({
      category: key,
      audits: audits.filter((audit) => audit.category === key),
    }))
    .filter((group) => group.audits.length > 0);
};

const scoreOf = (one: AuditMeasurement | null) =>
  one?.status === "done" ? (one.scores?.performance ?? null) : null;

const stateWord = (one: AuditMeasurement | null) => {
  if (!one) return "–";
  if (one.status === "failed") return t("lighthouse.errorChip");
  if (one.status === "pending") return t("auditLighthouse.waiting");
  return "–";
};

const metricOf = (one: AuditMeasurement | null, key: "lcp" | "tbt") => {
  const value = one?.metrics?.[key] ?? null;
  return value === null ? "–" : formatMetric(key, value);
};

const countText = (one: AuditMeasurement | null) => {
  if (one?.status !== "done") return "–";
  return String(findingCount(one) ?? t("lighthouse.unavailable"));
};

const reasonOf = (page: AuditLighthousePage) =>
  page.reason === "start"
    ? t("auditLighthouse.homepage")
    : page.pattern
      ? t("auditLighthouse.pattern", { pattern: page.pattern })
      : "";

const failuresOf = (page: AuditLighthousePage) =>
  LIGHTHOUSE_DEVICES.flatMap((name) => {
    const one = page[name];
    if (one?.status !== "failed") return [];
    const reason = failureReason(t, one.errorMessage ?? "", one.runDurationMs);
    return [`${t(`lighthouse.device.${name}`)}: ${reason}`];
  });

const exportOf = (one: AuditMeasurement, payload = false) =>
  `${props.exportUrl}?measurement=${encodeURIComponent(one.id)}${payload ? "&payload=true" : ""}`;
</script>

<template>
  <AppDetailState v-if="failed && !data" kind="error" @retry="$emit('retry')" />
  <AppDetailState v-else-if="!data" kind="loading" />

  <RhCard v-else-if="!data.enabled" :title="$t('auditLighthouse.offTitle')">
    <p class="mt-1.5 text-sm text-fg-2">{{ $t("auditLighthouse.offText") }}</p>
    <AppCapabilityGate
      capability="project.write"
      :label="$t('auditLighthouse.start')"
      class="mt-4"
    >
      <RhButton class="mt-4" :disabled="busy" @click="$emit('start')">
        {{ $t("auditLighthouse.start") }}
      </RhButton>
    </AppCapabilityGate>
  </RhCard>

  <AppDetailState
    v-else-if="data.pages.length === 0"
    kind="empty"
    :message="$t('auditLighthouse.empty')"
  />

  <div v-else class="min-w-0 space-y-[22px]">
    <RhKpiStrip :kpis="kpis" />

    <p
      v-if="totals && totals.openMeasurements > 0"
      class="text-sm text-fg-2"
      role="status"
    >
      {{
        $t("auditLighthouse.progress", {
          done: data.summary.done,
          total: totals.measurements,
          open: totals.openMeasurements,
        })
      }}
    </p>

    <section class="min-w-0">
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <h2 class="text-[17px] font-medium text-fg">
          {{
            view === "findings"
              ? $t("auditLighthouse.findingsTitle")
              : $t("auditLighthouse.measuredPages")
          }}
        </h2>
        <span class="text-[14.5px] text-fg-2">
          {{
            view === "findings"
              ? $t("auditLighthouse.findingsSort")
              : $t("auditLighthouse.pagesHint")
          }}
        </span>
        <RhSegmented
          v-model="view"
          class="ml-auto"
          :label="$t('auditLighthouse.viewLabel')"
          :options="views"
        />
      </div>

      <template v-if="view === 'findings'">
        <p v-if="findings.length === 0" class="mt-3 text-sm text-fg-2">
          {{
            totals && totals.mobileKnown + totals.desktopKnown > 0
              ? $t("lighthouse.noFindings")
              : $t("lighthouse.findingsUnavailable")
          }}
        </p>
        <div v-else class="relative mt-2 overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="border-b border-line text-[13px] text-fg-2">
                <th class="py-2 pr-3 text-left font-medium">
                  {{ $t("lighthouse.findingColumn") }}
                </th>
                <th class="py-2 pr-3 text-left font-medium">
                  {{ $t("lighthouse.categoryColumn") }}
                </th>
                <template v-for="name in LIGHTHOUSE_DEVICES" :key="name">
                  <th class="w-36 py-2 pr-3 text-left font-medium">
                    {{
                      $t(
                        "auditLighthouse.deviceColumn",
                        {
                          device: $t(`lighthouse.device.${name}`),
                          n:
                            name === "mobile"
                              ? totals!.mobileKnown
                              : totals!.desktopKnown,
                        },
                        name === "mobile"
                          ? totals!.mobileKnown
                          : totals!.desktopKnown,
                      )
                    }}
                  </th>
                  <th class="w-28 py-2 pr-3 text-right font-medium">
                    {{ $t("auditLighthouse.averageSaving") }}
                  </th>
                </template>
              </tr>
            </thead>
            <tbody>
              <template v-for="finding in findings" :key="finding.id">
                <tr class="border-t border-line-soft">
                  <td class="py-2.5 pr-3">
                    <button
                      type="button"
                      class="flex cursor-pointer items-start gap-2 text-left text-fg"
                      :aria-expanded="openFindings.includes(finding.id)"
                      @click="openFindings = flip(openFindings, finding.id)"
                    >
                      <Icon
                        :name="
                          openFindings.includes(finding.id)
                            ? 'lucide:chevron-down'
                            : 'lucide:chevron-right'
                        "
                        class="mt-1 size-3.5 shrink-0 text-fg-3"
                        aria-hidden="true"
                      />
                      {{ finding.title }}
                    </button>
                  </td>
                  <td class="py-2.5 pr-3 text-fg-2">
                    {{ $t(`lighthouse.categories.${finding.category}`) }}
                  </td>
                  <template v-for="name in LIGHTHOUSE_DEVICES" :key="name">
                    <td class="py-2.5 pr-3 tabular-nums">
                      <span class="block text-fg">
                        {{ reachText(finding[name]) }}
                      </span>
                      <RhMeter
                        v-if="finding[name].total > 0"
                        class="mt-1 max-w-24"
                        :pct="
                          (finding[name].affected / finding[name].total) * 100
                        "
                      />
                    </td>
                    <td class="py-2.5 pr-3 text-right text-fg tabular-nums">
                      {{ averageSaving(finding[name]) }}
                    </td>
                  </template>
                </tr>
                <tr v-if="openFindings.includes(finding.id)">
                  <td colspan="6" class="pb-3 pl-[22px]">
                    <p class="text-[13.5px] text-fg-2">
                      {{ plainDescription(finding.description) }}
                    </p>
                    <ul class="mt-2 divide-y divide-line-soft">
                      <li
                        v-for="page in shownPages(finding)"
                        :key="page.auditPageId"
                        class="flex flex-wrap items-baseline gap-x-5 gap-y-1 py-1.5 text-[13.5px]"
                      >
                        <span
                          class="min-w-0 flex-1 font-mono text-[13px] break-all text-fg"
                        >
                          {{ urlPath(page.url) }}
                        </span>
                        <span
                          v-for="name in LIGHTHOUSE_DEVICES"
                          :key="name"
                          class="text-fg-2 tabular-nums"
                        >
                          {{
                            $t("lighthouse.perDevice", {
                              device: $t(`lighthouse.device.${name}`),
                              value: pageSaving(page[name]),
                            })
                          }}
                        </span>
                      </li>
                    </ul>
                    <button
                      v-if="finding.pages.length > shownPages(finding).length"
                      type="button"
                      class="rh-link mt-1.5 cursor-pointer text-[13.5px]"
                      @click="allPagesOf = flip(allPagesOf, finding.id)"
                    >
                      {{
                        $t(
                          "auditLighthouse.morePages",
                          { n: finding.pages.length - PAGES_SHOWN },
                          finding.pages.length - PAGES_SHOWN,
                        )
                      }}
                    </button>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
          <p class="mt-2 text-[13px] text-fg-2">
            {{ $t("lighthouse.passed") }}
          </p>
        </div>
      </template>

      <div v-else class="relative mt-2 overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b border-line text-[13px] text-fg-2">
              <th class="py-2 pr-3 text-left font-medium">
                {{ $t("auditLighthouse.pageColumn") }}
              </th>
              <th class="py-2 pr-3 text-left font-medium">
                {{ $t("lighthouse.device.mobile") }}
              </th>
              <th class="py-2 pr-3 text-left font-medium">
                {{ $t("lighthouse.device.desktop") }}
              </th>
              <th class="py-2 pr-3 text-right font-medium whitespace-nowrap">
                {{ $t("auditLighthouse.lcpMobile") }}
              </th>
              <th class="py-2 pr-3 text-right font-medium whitespace-nowrap">
                {{ $t("auditLighthouse.tbtMobile") }}
              </th>
              <th class="py-2 text-right font-medium whitespace-nowrap">
                {{ $t("auditLighthouse.findingsColumn") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <template v-for="page in data.pages" :key="page.auditPageId">
              <tr class="border-t border-line-soft align-top">
                <td class="py-2.5 pr-3">
                  <button
                    type="button"
                    class="flex cursor-pointer items-start gap-2 text-left"
                    :aria-expanded="openPages.includes(page.auditPageId)"
                    @click="openPages = flip(openPages, page.auditPageId)"
                  >
                    <Icon
                      :name="
                        openPages.includes(page.auditPageId)
                          ? 'lucide:chevron-down'
                          : 'lucide:chevron-right'
                      "
                      class="mt-1 size-3.5 shrink-0 text-fg-3"
                      aria-hidden="true"
                    />
                    <span class="min-w-0">
                      <span
                        class="block font-mono text-[13px] break-all text-blue-ink"
                      >
                        {{ urlPath(page.url) }}
                      </span>
                      <span class="block text-[13px] text-fg-2">
                        {{ reasonOf(page) }}
                      </span>
                      <span
                        v-for="failure in failuresOf(page)"
                        :key="failure"
                        class="block text-[13px] text-red"
                      >
                        {{ failure }}
                      </span>
                    </span>
                  </button>
                </td>
                <td
                  v-for="name in LIGHTHOUSE_DEVICES"
                  :key="name"
                  class="py-2.5 pr-3"
                >
                  <RhChip
                    v-if="scoreOf(page[name]) !== null"
                    :tone="RATING_TONE[scoreRating(scoreOf(page[name])!)]"
                  >
                    {{ scoreOf(page[name]) }}
                  </RhChip>
                  <RhChip
                    v-else-if="page[name]?.status === 'failed'"
                    tone="bad"
                  >
                    {{ stateWord(page[name]) }}
                  </RhChip>
                  <span v-else class="text-fg-2">
                    {{ stateWord(page[name]) }}
                  </span>
                </td>
                <td class="py-2.5 pr-3 text-right text-fg tabular-nums">
                  {{ metricOf(page.mobile, "lcp") }}
                </td>
                <td class="py-2.5 pr-3 text-right text-fg tabular-nums">
                  {{ metricOf(page.mobile, "tbt") }}
                </td>
                <td class="py-2.5 text-right text-fg tabular-nums">
                  {{ countText(page.mobile) }} / {{ countText(page.desktop) }}
                </td>
              </tr>
              <tr v-if="openPages.includes(page.auditPageId)">
                <td colspan="6" class="pb-4 pl-[22px]">
                  <div class="flex flex-wrap items-center gap-2">
                    <RhSegmented
                      :model-value="device"
                      :label="$t('lighthouse.deviceLabel')"
                      :options="deviceOptions"
                      @update:model-value="pickDevice"
                    />
                    <RhSegmented
                      :model-value="category"
                      :label="$t('lighthouse.categoryLabel')"
                      :options="categoryOptions(page)"
                      @update:model-value="pickCategory"
                    />
                    <div class="ml-auto flex flex-wrap items-center gap-2">
                      <RhButton
                        v-if="page[device]?.status === 'done'"
                        variant="secondary"
                        :href="exportOf(page[device]!)"
                        download
                      >
                        {{ $t("auditLighthouse.findingsJson") }}
                      </RhButton>
                      <RhButton
                        v-if="page[device]?.hasPayload"
                        variant="secondary"
                        :href="exportOf(page[device]!, true)"
                        download
                      >
                        {{ $t("auditLighthouse.fullJson") }}
                      </RhButton>
                      <a
                        :href="page.url"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="rh-link text-sm"
                      >
                        {{ $t("auditLighthouse.openPage") }}
                      </a>
                    </div>
                  </div>
                  <p
                    v-if="
                      page[device]?.status === 'done' &&
                      page[device]!.failedAudits == null
                    "
                    class="mt-3 text-sm text-fg-2"
                  >
                    {{ $t("lighthouse.findingsUnavailable") }}
                  </p>
                  <p
                    v-else-if="
                      page[device]?.status === 'done' &&
                      auditsOf(page).length === 0
                    "
                    class="mt-3 text-sm text-fg-2"
                  >
                    {{ $t("lighthouse.noFindings") }}
                  </p>
                  <div
                    v-for="group in groupsOf(page)"
                    :key="group.category"
                    class="mt-3"
                  >
                    <h3 class="text-[13.5px] text-fg-2">
                      {{ $t(`lighthouse.categories.${group.category}`) }}
                      {{
                        $t(
                          "auditLighthouse.categoryCount",
                          { n: group.audits.length },
                          group.audits.length,
                        )
                      }}
                    </h3>
                    <AppLighthouseDeviceFindings :audits="group.audits" />
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </section>

    <RhRowList
      v-if="data.failures.length > 0"
      :title="$t('auditLighthouse.failedTitle')"
    >
      <div
        v-for="item in data.failures"
        :key="`${item.url}:${item.device}`"
        class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm"
      >
        <span class="font-mono text-[13px] break-all text-fg">
          {{ urlPath(item.url) }}
        </span>
        <span class="text-fg-2">
          {{ $t(`lighthouse.device.${item.device}`) }}
        </span>
        <span class="min-w-0 flex-1 text-fg-2">
          {{ failureReason(t, item.errorMessage ?? "", item.runDurationMs) }}.
          {{ $t("auditLighthouse.failedNote") }}
        </span>
        <RhChip tone="bad">{{ $t("lighthouse.errorChip") }}</RhChip>
      </div>
    </RhRowList>
  </div>
</template>
