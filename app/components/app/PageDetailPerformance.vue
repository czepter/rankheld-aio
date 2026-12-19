<script setup lang="ts">
import { shortDay } from "~/utils/audit-results";
import { formatDateTime } from "~~/shared/utils/detail-format";
import {
  countByCategory,
  deviceFindings,
  failureReason,
  formatMetric,
  formatSaving,
  mergeFindings,
  METRIC_KEYS,
  plainDescription,
  RATING_TONE,
  scoreRating,
  type LighthouseRating,
  type MergedFinding,
  type PageLighthouseDevices,
} from "~~/shared/utils/lighthouse";
import { displayUrl } from "~/utils/prototype-format";
import {
  LIGHTHOUSE_CATEGORIES,
  LIGHTHOUSE_DEVICES,
  type LighthouseCategory,
  type LighthouseDevice,
} from "~~/shared/types/lighthouse";

/* The Performance tab of a page: what was measured and what it failed. */
const props = defineProps<{
  lighthouse: PageLighthouseDevices;
  status: "loading" | "failed" | "ready";
  /** The page's Lighthouse export route. */
  exportUrl: string;
}>();

defineEmits<{ retry: [] }>();

const { t } = useI18n();
const { isAdmin } = useAuth();
const localePath = useLocalePath();

const views = computed(() =>
  LIGHTHOUSE_DEVICES.map((device) => ({
    device,
    view: props.lighthouse[device],
  })),
);
const measured = computed(() =>
  views.value.filter(({ view }) => view?.measured),
);

/* Nothing was ever tried on either device. */
const untouched = computed(() =>
  views.value.every(
    ({ view }) => !view?.measured && !view?.error && !view?.history.length,
  ),
);
const serviceMissing = computed(() =>
  views.value.some(({ view }) => view?.serviceConfigured === false),
);

const canonical = computed(() => {
  const view = views.value.find((item) => item.view)?.view;
  return view && view.measuredPage.cuid !== view.page.cuid
    ? displayUrl(view.measuredPage.url)
    : null;
});

const stamp = (at: string) =>
  `${shortDay(at)}, ${formatDateTime(at).slice(-5)}`;

const failures = computed(() =>
  views.value.flatMap(({ device, view }) => {
    if (!view?.error) return [];
    const run = view.history.find((entry) => entry.at === view.error!.at);
    return [
      [
        t("lighthouse.failedBanner", {
          device: t(`lighthouse.device.${device}`),
          when: stamp(view.error.at),
          reason: failureReason(t, view.error.message, run?.runDurationMs),
        }),
        view.capturedAt
          ? t("lighthouse.showingRun", { when: shortDay(view.capturedAt) })
          : null,
      ]
        .filter(Boolean)
        .join(" "),
    ];
  }),
);

/* ── Numbers ─────────────────────────────────────────────────────────── */

type Cell = { text: string; rating: LighthouseRating | null };

const SCORE_KEYS = {
  performance: "performance",
  accessibility: "accessibility",
  "best-practices": "bestPractices",
  seo: "seo",
} as const;

function scoreCell(device: LighthouseDevice, category: LighthouseCategory) {
  const score =
    props.lighthouse[device]?.scores?.[SCORE_KEYS[category]] ?? null;
  return {
    text: score === null ? "–" : String(score),
    rating: score === null ? null : scoreRating(score),
  };
}

function metricCell(
  device: LighthouseDevice,
  key: (typeof METRIC_KEYS)[number],
): Cell {
  const view = props.lighthouse[device];
  const value = view?.metrics?.[key] ?? null;
  return {
    text: value === null ? "–" : formatMetric(key, value),
    rating: value === null ? null : (view?.ratings[key] ?? null),
  };
}

const rows = computed(() => [
  ...LIGHTHOUSE_CATEGORIES.map((category) => ({
    key: category as string,
    label: t(`lighthouse.categories.${category}`),
    name: null as string | null,
    mobile: scoreCell("mobile", category),
    desktop: scoreCell("desktop", category),
  })),
  ...METRIC_KEYS.map((key) => ({
    key: key as string,
    label: t(`lighthouse.metrics.${key}.short`),
    name: t(`lighthouse.metrics.${key}.name`),
    mobile: metricCell("mobile", key),
    desktop: metricCell("desktop", key),
  })),
]);

const measurementNotes = computed(() =>
  views.value.map(({ device, view }) => {
    const name = t(`lighthouse.device.${device}`);
    if (!view?.measured || !view.capturedAt) {
      return {
        device,
        text: t(
          device === "mobile"
            ? "lighthouse.mobileNever"
            : "lighthouse.desktopNever",
        ),
        duration: null,
      };
    }
    return {
      device,
      text: t(
        view.lighthouseVersion
          ? "lighthouse.measuredAt"
          : "lighthouse.measuredAtPlain",
        {
          device: name,
          when: formatDateTime(view.capturedAt),
          version: view.lighthouseVersion,
        },
      ),
      duration: view.runDurationMs
        ? t("lighthouse.duration", {
            seconds: Math.round(view.runDurationMs / 1000),
          })
        : null,
    };
  }),
);

const history = computed(() =>
  views.value.map(({ device, view }) => ({
    device,
    runs: (view?.history ?? []).map((run) => {
      const failed = run.performanceScore === null;
      return {
        key: run.at,
        day: shortDay(run.at),
        failed,
        rating: failed ? null : scoreRating(run.performanceScore!),
        score: run.performanceScore,
        text: failed
          ? failureReason(t, run.errorMessage ?? "", run.runDurationMs)
          : t("lighthouse.historyLine", {
              score: run.performanceScore,
              lcp: run.lcp === null ? "–" : formatMetric("lcp", run.lcp),
            }),
      };
    }),
  })),
);

/* ── Findings ────────────────────────────────────────────────────────── */

const findings = computed(() =>
  mergeFindings(
    Object.fromEntries(
      views.value.map(({ device, view }) => [device, view?.failedAudits]),
    ),
  ),
);
const unavailable = computed(() =>
  measured.value.every(({ view }) => view!.failedAudits == null),
);

const category = ref<"all" | LighthouseCategory>("all");
const categoryOptions = (
  list: ReadonlyArray<{ category: LighthouseCategory }>,
) => {
  const counts = countByCategory(list);
  return [
    { value: "all", label: t("lighthouse.all"), count: String(list.length) },
    ...LIGHTHOUSE_CATEGORIES.map((key) => ({
      value: key,
      label: t(`lighthouse.categories.${key}`),
      count: String(counts[key]),
    })),
  ];
};
const inCategory = <T extends { category: LighthouseCategory }>(list: T[]) =>
  category.value === "all"
    ? list
    : list.filter((item) => item.category === category.value);
const pickCategory = (value: string) => {
  category.value = value as "all" | LighthouseCategory;
};

function findingCell(finding: MergedFinding, device: LighthouseDevice) {
  const view = props.lighthouse[device];
  if (!view?.measured || view.failedAudits == null) {
    return t("lighthouse.unavailable");
  }
  const audit = finding[device];
  if (!audit) return "–";
  const saving = formatSaving(audit);
  return saving
    ? t("lighthouse.about", { value: saving })
    : t("lighthouse.finding");
}

const open = ref<string[]>([]);
const toggle = (id: string) => {
  open.value = open.value.includes(id)
    ? open.value.filter((other) => other !== id)
    : [...open.value, id];
};

/* ── Narrow screens: one device at a time ────────────────────────────── */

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
const oneDevice = computed(() =>
  deviceFindings(device.value, props.lighthouse[device.value]?.failedAudits),
);
const oneHistory = computed(
  () => history.value.find((entry) => entry.device === device.value)!.runs,
);

/* Scores of the successful runs, oldest first, on a 0 to 100 scale. */
const chart = computed(() => {
  const scores = [...oneHistory.value]
    .reverse()
    .flatMap((run) => (run.score === null ? [] : [run.score]));
  if (scores.length < 2) return null;
  const step = 100 / (scores.length - 1);
  return scores
    .map((score, index) => `${index * step},${40 - (score / 100) * 40}`)
    .join(" ");
});
</script>

<template>
  <AppDetailState v-if="status === 'loading'" kind="loading" />
  <AppDetailState
    v-else-if="status === 'failed'"
    kind="error"
    @retry="$emit('retry')"
  />
  <AppDetailState
    v-else-if="untouched"
    kind="empty"
    :message="
      serviceMissing ? $t('lighthouse.serviceMissing') : $t('lighthouse.never')
    "
  >
    <RhButton
      v-if="serviceMissing && isAdmin"
      :to="localePath('/admin/settings')"
      class="mt-3"
    >
      {{ $t("lighthouse.setup") }}
    </RhButton>
  </AppDetailState>
  <div v-else class="flex min-w-0 flex-col gap-[22px]">
    <p v-if="canonical" class="text-sm text-fg-2">
      {{ $t("lighthouse.canonicalMeasured", { url: canonical }) }}
    </p>
    <div
      v-for="failure in failures"
      :key="failure"
      class="flex flex-wrap items-center gap-2.5 rounded-md bg-raised px-3.5 py-2.5 text-[13.5px] text-fg"
    >
      <RhChip tone="bad">{{ $t("lighthouse.errorChip") }}</RhChip>
      <span class="min-w-0">{{ failure }}</span>
    </div>

    <AppPageDetailPerformanceSummary
      class="order-1 md:hidden"
      :lighthouse="lighthouse"
      status="ready"
    />

    <div
      class="order-3 grid grid-cols-[minmax(0,1fr)] gap-11 md:order-2 xl:grid-cols-[minmax(0,1fr)_340px]"
    >
      <section
        class="min-w-0 rounded-xl bg-card px-[22px] py-5 shadow-card max-md:px-4"
      >
        <div class="flex flex-wrap items-baseline gap-x-2.5">
          <h2 class="text-[17px] font-medium text-fg">
            {{ $t("lighthouse.metricsTitle") }}
          </h2>
          <span class="text-[14.5px] text-fg-2">
            {{ $t("lighthouse.metricsSubtitle") }}
          </span>
        </div>

        <table class="mt-2 w-full text-sm max-md:hidden">
          <thead>
            <tr class="border-b border-line text-[13px] text-fg-2">
              <th class="py-2 pr-3 text-left font-medium">
                {{ $t("lighthouse.metricColumn") }}
              </th>
              <th
                v-for="{ device: name, view } in views"
                :key="name"
                class="py-2 pl-3 text-left font-medium"
              >
                <span class="inline-flex items-center gap-2">
                  {{ $t(`lighthouse.device.${name}`) }}
                  <RhChip v-if="view?.error" tone="bad">
                    {{ $t("lighthouse.errorChip") }}
                  </RhChip>
                </span>
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-line-soft">
            <tr v-for="row in rows" :key="row.key">
              <th scope="row" class="py-2.5 pr-3 text-left font-normal">
                <span class="text-fg">{{ row.label }}</span>
                <span v-if="row.name" class="ml-2 text-[13px] text-fg-2">
                  {{ row.name }}
                </span>
              </th>
              <td
                v-for="{ device: name, view } in views"
                :key="name"
                class="py-2.5 pl-3 tabular-nums"
                :class="view?.error ? 'opacity-60' : ''"
              >
                <span class="inline-flex flex-wrap items-center gap-2">
                  <span class="text-fg">{{ row[name].text }}</span>
                  <RhChip
                    v-if="row[name].rating"
                    :tone="RATING_TONE[row[name].rating!]"
                  >
                    {{ $t(`lighthouse.rating.${row[name].rating}`) }}
                  </RhChip>
                </span>
              </td>
            </tr>
          </tbody>
        </table>

        <dl class="mt-3 grid grid-cols-2 gap-3 md:hidden">
          <div v-for="row in rows" :key="row.key" class="min-w-0">
            <dt class="text-[13px] text-fg-2">
              {{ row.name ?? row.label }}
            </dt>
            <dd class="mt-0.5 flex flex-wrap items-center gap-2 text-sm">
              <span class="text-fg tabular-nums">{{ row[device].text }}</span>
              <RhChip
                v-if="row[device].rating"
                :tone="RATING_TONE[row[device].rating!]"
              >
                {{ $t(`lighthouse.rating.${row[device].rating}`) }}
              </RhChip>
            </dd>
          </div>
        </dl>

        <ul class="mt-3 space-y-1 text-[13px] text-fg-2">
          <li
            v-for="note in measurementNotes"
            :key="note.device"
            class="flex flex-wrap justify-between gap-x-4"
          >
            <span>{{ note.text }}</span>
            <span v-if="note.duration">{{ note.duration }}</span>
          </li>
        </ul>
      </section>

      <div class="min-w-0 space-y-[34px]">
        <svg
          v-if="chart"
          class="h-24 w-full md:hidden"
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polyline
            :points="chart"
            fill="none"
            stroke="var(--blue)"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <RhRowList
          v-for="entry in history"
          :key="entry.device"
          :class="entry.device === device ? '' : 'max-md:hidden'"
          :title="
            $t('lighthouse.historyTitle', {
              device: $t(`lighthouse.device.${entry.device}`),
            })
          "
        >
          <p v-if="entry.runs.length === 0" class="py-2.5 text-sm text-fg-2">
            {{
              entry.device === "mobile"
                ? $t("lighthouse.mobileNever")
                : $t("lighthouse.desktopNever")
            }}
          </p>
          <div
            v-for="run in entry.runs"
            :key="run.key"
            class="flex items-center gap-3 py-2.5 text-sm"
          >
            <span class="shrink-0 text-fg-2 tabular-nums">{{ run.day }}</span>
            <span class="min-w-0 flex-1 text-fg tabular-nums">
              {{ run.text }}
            </span>
            <RhChip v-if="run.failed" tone="bad">
              {{ $t("lighthouse.errorChip") }}
            </RhChip>
            <RhChip v-else :tone="RATING_TONE[run.rating!]">
              {{ $t(`lighthouse.rating.${run.rating}`) }}
            </RhChip>
          </div>
        </RhRowList>
      </div>
    </div>

    <section v-if="measured.length > 0" class="order-2 min-w-0 md:order-3">
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <h2 class="text-[17px] font-medium text-fg">
          {{ $t("lighthouse.findingsTitle") }}
        </h2>
        <span class="text-[14.5px] text-fg-2 max-md:hidden">
          {{ $t("lighthouse.findingsSort") }}
        </span>
        <div class="ml-auto md:hidden">
          <AppLighthouseExportMenu
            :export-url="exportUrl"
            :findings="findings"
            :label="$t('lighthouse.findingsExport')"
          />
        </div>
      </div>

      <template v-if="unavailable">
        <p class="mt-3 text-sm font-medium text-fg">
          {{ $t("lighthouse.findingsUnavailableTitle") }}
        </p>
        <p class="mt-1 text-sm text-fg-2">
          {{ $t("lighthouse.findingsUnavailable") }}
        </p>
      </template>
      <p v-else-if="findings.length === 0" class="mt-3 text-sm text-fg-2">
        {{ $t("lighthouse.noFindings") }}
      </p>
      <template v-else>
        <div class="mt-3 max-md:hidden">
          <RhSegmented
            :model-value="category"
            :label="$t('lighthouse.categoryLabel')"
            :options="categoryOptions(findings)"
            @update:model-value="pickCategory"
          />
          <table class="mt-2 w-full text-sm">
            <thead>
              <tr class="border-b border-line text-[13px] text-fg-2">
                <th class="py-2 pr-3 text-left font-medium">
                  {{ $t("lighthouse.findingColumn") }}
                </th>
                <th class="py-2 pr-3 text-left font-medium">
                  {{ $t("lighthouse.categoryColumn") }}
                </th>
                <th class="w-28 py-2 pr-3 text-right font-medium">
                  {{ $t("lighthouse.device.mobile") }}
                </th>
                <th class="w-28 py-2 text-right font-medium">
                  {{ $t("lighthouse.device.desktop") }}
                </th>
              </tr>
            </thead>
            <tbody>
              <template
                v-for="finding in inCategory(findings)"
                :key="finding.id"
              >
                <tr class="border-t border-line-soft">
                  <td class="py-2.5 pr-3">
                    <button
                      type="button"
                      class="flex cursor-pointer items-start gap-2 text-left text-fg"
                      :aria-expanded="open.includes(finding.id)"
                      @click="toggle(finding.id)"
                    >
                      <Icon
                        :name="
                          open.includes(finding.id)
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
                  <td class="py-2.5 pr-3 text-right text-fg tabular-nums">
                    {{ findingCell(finding, "mobile") }}
                  </td>
                  <td class="py-2.5 text-right text-fg tabular-nums">
                    {{ findingCell(finding, "desktop") }}
                  </td>
                </tr>
                <tr v-if="open.includes(finding.id)">
                  <td
                    colspan="4"
                    class="pb-3 pl-[22px] text-[13.5px] text-fg-2"
                  >
                    <p>{{ plainDescription(finding.description) }}</p>
                    <template v-for="name in LIGHTHOUSE_DEVICES" :key="name">
                      <p v-if="finding[name]?.displayValue" class="mt-1">
                        {{
                          $t("lighthouse.perDevice", {
                            device: $t(`lighthouse.device.${name}`),
                            value: finding[name]!.displayValue,
                          })
                        }}
                      </p>
                    </template>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
          <p class="mt-2 text-[13px] text-fg-2">
            {{ $t("lighthouse.passed") }}
          </p>
        </div>

        <div class="mt-3 min-w-0 md:hidden">
          <RhSegmented
            :model-value="device"
            :label="$t('lighthouse.deviceLabel')"
            :options="deviceOptions"
            @update:model-value="pickDevice"
          />
          <div class="mt-2 overflow-x-auto">
            <RhSegmented
              :model-value="category"
              :label="$t('lighthouse.categoryLabel')"
              :options="categoryOptions(oneDevice)"
              @update:model-value="pickCategory"
            />
          </div>
          <AppLighthouseDeviceFindings :audits="inCategory(oneDevice)" />
          <p class="mt-2 text-[13px] text-fg-2">
            {{ $t("lighthouse.lighthouseText") }}
          </p>
        </div>
      </template>
    </section>
  </div>
</template>
