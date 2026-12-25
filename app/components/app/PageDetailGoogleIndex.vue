<script setup lang="ts">
import { formatCount, formatDateTime } from "~~/shared/utils/detail-format";
import { shortDay } from "~/utils/audit-results";
import {
  canonicalDiffers,
  coverageKey,
  googleStatus,
  inspectionHistory,
  inspectionValue,
  INSPECTION_PROBLEMS,
  richResultLabel,
  type GoogleCheckFailure,
  type InspectionChange,
  type InspectionProblem,
} from "~/utils/google-index";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import type { RhFact } from "~/utils/rh-types";
import type { SearchConsoleConnection } from "~/composables/useUrlInspection";
import type {
  InspectionQuotaInfo,
  PageGoogleIndex,
  UrlInspectionRecord,
} from "~~/shared/types/inspection";

const props = defineProps<{
  googleIndex: PageGoogleIndex | null;
  connection: SearchConsoleConnection;
  quota: InspectionQuotaInfo | null;
  checking: boolean;
  failure: GoogleCheckFailure | null;
  /** Newest first; null until read. */
  history: UrlInspectionRecord[] | null;
  historyFailed: boolean;
  /** The list reaches back to the first check. */
  historyComplete: boolean;
  /** The page's host, to print Google's canonical as a path. */
  host: string | null;
  settingsPath: string;
}>();

const emit = defineEmits<{ check: []; open: [] }>();

const { t } = useI18n();

const SEARCH_CONSOLE_URL = "https://search.google.com/search-console";

const latest = computed(() => props.googleIndex?.latest ?? null);
const property = computed(() =>
  "propertyUrl" in props.connection ? props.connection.propertyUrl : "",
);

const coverage = (state: string | null | undefined) => {
  if (!state) return t("googleIndex.values.unknown");
  const key = coverageKey(state);
  return key ? t(`googleIndex.coverage.${key}`) : state;
};

/* The last check's answer, else what the quota already says. */
const problemKey = computed<InspectionProblem | null>(() => {
  if (props.failure) return props.failure.problem;
  if (props.connection.state === "reauth") return "reauth";
  if (props.quota?.dayRemaining === 0) return "day";
  return props.quota?.minuteRemaining === 0 ? "minute" : null;
});

const problem = computed(() =>
  problemKey.value
    ? { key: problemKey.value, ...INSPECTION_PROBLEMS[problemKey.value] }
    : null,
);

const problemText = computed(() => {
  const key = problemKey.value;
  if (!key) return "";
  const message = {
    timeout: () => t("googleIndex.errors.timeout"),
    permission: () =>
      `${t("googleIndex.errors.permission")} ${t("googleIndex.errors.permissionDetail")}`,
    rejected: () => t("googleIndex.errors.rejected"),
    outside: () =>
      t("googleIndex.errors.outsidePage", { property: property.value }),
    unknownPage: () => t("urlInspection.unknownPage"),
    day: () => t("urlInspection.quotaDay"),
    minute: () => t("googleIndex.errors.minutePage"),
    reauth: () => t("googleIndex.errors.reauth"),
  }[key]();
  const failed = ["timeout", "permission", "rejected"].includes(key);
  const shown = props.googleIndex;
  if (!failed || !shown || !props.failure) return message;
  return [
    t("googleIndex.failedCheck", {
      when: formatDateTime(props.failure.at),
      message,
    }),
    t("googleIndex.showingCheck", {
      when: formatDateTime(shown.inspectedAt),
    }),
  ].join(" ");
});

/* Nothing to press where asking cannot bring an answer. */
const canCheck = computed(
  () =>
    props.connection.state !== "missing" &&
    !["reauth", "outside", "unknownPage"].includes(problemKey.value ?? ""),
);
const spent = computed(
  () => props.quota?.dayRemaining === 0 || props.quota?.minuteRemaining === 0,
);
const buttonLabel = computed(() => {
  if (props.checking) return t("googleIndex.checking");
  return props.failure ? t("googleIndex.again") : t("googleIndex.check");
});

const googleCanonical = computed(() => {
  const url = latest.value?.googleCanonical;
  return url ? displayProjectRelativeUrl(url, props.host) : null;
});
const differs = computed(() =>
  latest.value ? canonicalDiffers(latest.value) : false,
);

const open = ref(false);
function toggle() {
  open.value = !open.value;
  if (open.value) emit("open");
}

const facts = computed<RhFact[]>(() => {
  const record = latest.value;
  if (!record) return [];
  const list: RhFact[] = [];
  const add = (key: string, value: string) =>
    list.push({ key, label: t(`googleIndex.facts.${key}`), value });
  const none = t("googleIndex.none");

  add("crawledAs", inspectionValue(t, "crawledAs", record.crawledAs));
  add("pageFetch", inspectionValue(t, "pageFetchState", record.pageFetchState));
  add("robots", inspectionValue(t, "robotsTxtState", record.robotsTxtState));
  add("indexing", inspectionValue(t, "indexingState", record.indexingState));
  add(
    "userCanonical",
    record.userCanonical
      ? displayProjectRelativeUrl(record.userCanonical, props.host)
      : none,
  );
  add(
    "sitemaps",
    record.referringSitemaps
      .map((url) => displayProjectRelativeUrl(url, props.host))
      .join(", ") || none,
  );
  add("richResults", richResults(record));
  if (record.mobileUsability) {
    add(
      "mobile",
      t(
        record.mobileUsability.verdict === "PASS"
          ? "googleIndex.mobilePassed"
          : "googleIndex.mobileFailed",
      ),
    );
  }
  return list;
});

function richResults(record: UrlInspectionRecord) {
  const found = record.richResults;
  if (!found) return t("googleIndex.richNone");
  const problems = found.byType.flatMap(({ type, errors, warnings }) => {
    const name = richResultLabel(type, t);
    return [
      errors
        ? t("googleIndex.richErrors", { type: name, n: errors }, errors)
        : null,
      warnings
        ? t("googleIndex.richWarnings", { type: name, n: warnings }, warnings)
        : null,
    ].filter((part) => part !== null);
  });
  return problems.join(", ") || t("googleIndex.richValid");
}

const changes = computed(() =>
  inspectionHistory(props.history ?? [], props.historyComplete),
);

function changeValue(change: InspectionChange, value: string | null) {
  switch (change.field) {
    case "coverage_state":
      return coverage(value);
    case "verdict":
      return t(`googleIndex.status.${googleStatus(value)}`);
    case "google_canonical":
    case "user_canonical":
      return value
        ? displayProjectRelativeUrl(value, props.host)
        : t("googleIndex.none");
    case "indexing_state":
      return inspectionValue(t, "indexingState", value);
    case "robots_txt_state":
      return inspectionValue(t, "robotsTxtState", value);
    case "page_fetch_state":
      return inspectionValue(t, "pageFetchState", value);
  }
}

const historyRows = computed(() => {
  const rows = changes.value.changes.map((change) => ({
    key: `${change.at}:${change.field}`,
    day: shortDay(change.at),
    text: t(`googleIndex.history.${change.field}`, {
      from: changeValue(change, change.from),
      to: changeValue(change, change.to),
    }),
  }));
  const first = changes.value.first;
  if (first) {
    rows.push({
      key: `${first.inspectedAt}:first`,
      day: shortDay(first.inspectedAt),
      text: t("googleIndex.history.first", {
        state: coverage(first.coverageState),
      }),
    });
  }
  return rows;
});
</script>

<template>
  <section class="min-w-0 rounded-xl bg-card px-[22px] py-5 shadow-card">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 class="text-[17px] font-medium text-fg">
          {{ $t("googleIndex.title") }}
        </h2>
        <template v-if="latest">
          <AppGoogleStatusChip :verdict="latest.verdict" />
          <span class="text-sm text-fg-2">
            {{ coverage(latest.coverageState) }}
          </span>
        </template>
        <span
          v-else-if="connection.state === 'missing'"
          class="text-sm text-fg-2"
        >
          {{ $t("googleIndex.notConnected") }}
        </span>
        <span v-else class="text-sm text-fg-2">
          {{ $t("urlInspection.notInspected") }}
        </span>
      </div>

      <div
        class="flex flex-wrap items-center gap-x-3.5 gap-y-2 max-sm:basis-full"
      >
        <template v-if="connection.state === 'missing'">
          <AppCapabilityGate
            capability="google.connect"
            :label="$t('googleIndex.connect')"
          >
            <RhButton :to="settingsPath">
              {{ $t("googleIndex.connect") }}
            </RhButton>
          </AppCapabilityGate>
        </template>
        <template v-else>
          <AppCapabilityGate
            v-if="problemKey === 'reauth'"
            capability="google.connect"
            :label="$t('googleIndex.reconnect')"
          >
            <RhButton :to="settingsPath">
              {{ $t("googleIndex.reconnect") }}
            </RhButton>
          </AppCapabilityGate>
          <AppCapabilityGate
            v-else-if="canCheck"
            capability="project.write"
            :label="buttonLabel"
          >
            <RhButton
              :disabled="checking || spent || connection.state === 'unknown'"
              @click="emit('check')"
            >
              {{ buttonLabel }}
            </RhButton>
          </AppCapabilityGate>
          <span v-if="quota" class="text-[13px] text-fg-2 tabular-nums">
            {{
              $t("urlInspection.quotaLine", {
                remaining: formatCount(quota.dayRemaining),
                limit: formatCount(quota.dayLimit),
              })
            }}
          </span>
        </template>
      </div>
    </div>

    <div
      v-if="problem"
      class="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-md bg-raised px-3.5 py-2.5 text-[13.5px] text-fg"
      role="status"
    >
      <RhChip :tone="problem.tone">
        {{ $t(`googleIndex.chips.${problem.chip}`) }}
      </RhChip>
      <span class="min-w-0">{{ problemText }}</span>
      <a
        v-if="problem.key === 'permission'"
        :href="SEARCH_CONSOLE_URL"
        target="_blank"
        rel="noopener noreferrer"
        class="rh-link"
      >
        {{ $t("googleIndex.openSearchConsole") }}
      </a>
    </div>

    <div v-if="checking && !latest" class="mt-4 space-y-2" aria-hidden="true">
      <div class="h-3.5 w-2/3 animate-pulse rounded bg-raised" />
      <div class="h-3.5 w-1/2 animate-pulse rounded bg-raised" />
    </div>

    <template v-if="latest">
      <dl
        class="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line-soft pt-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
      >
        <div>
          <dt class="text-[13px] text-fg-2">
            {{ $t("googleIndex.lastCrawl") }}
          </dt>
          <dd class="mt-0.5 text-sm text-fg tabular-nums">
            {{
              latest.lastCrawlAt
                ? formatDateTime(latest.lastCrawlAt)
                : $t("googleIndex.values.unknown")
            }}
          </dd>
        </div>
        <div class="min-w-0 max-sm:order-last max-sm:col-span-2">
          <dt class="text-[13px] text-fg-2">
            {{ $t("googleIndex.googleCanonical") }}
          </dt>
          <dd class="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-fg">
            <span
              v-if="googleCanonical"
              class="font-mono text-[13px] break-all"
            >
              {{ googleCanonical }}
            </span>
            <span v-else>{{ $t("googleIndex.none") }}</span>
            <RhChip v-if="differs" tone="warn">
              {{ $t("googleIndex.differs") }}
            </RhChip>
          </dd>
        </div>
        <div>
          <dt class="text-[13px] text-fg-2">
            {{ $t("googleIndex.checkedAt") }}
          </dt>
          <dd class="mt-0.5 text-sm text-fg tabular-nums">
            {{ formatDateTime(latest.inspectedAt) }}
          </dd>
        </div>
      </dl>

      <button
        type="button"
        class="rh-link mt-3.5 cursor-pointer text-[13.5px]"
        :aria-expanded="open"
        @click="toggle"
      >
        {{ open ? $t("googleIndex.hideAll") : $t("googleIndex.showAll") }}
      </button>

      <div
        v-if="open"
        class="mt-3 grid grid-cols-[minmax(0,1fr)] gap-x-11 gap-y-6 lg:grid-cols-2"
      >
        <div class="min-w-0">
          <RhFacts :items="facts" />
          <a
            v-if="latest.inspectionLink"
            :href="latest.inspectionLink"
            target="_blank"
            rel="noopener noreferrer"
            class="rh-link mt-2 inline-block text-[13.5px]"
          >
            {{ $t("googleIndex.inSearchConsole") }}
          </a>
        </div>
        <div class="min-w-0">
          <h3 class="text-[15px] font-medium text-fg">
            {{ $t("googleIndex.history.title") }}
          </h3>
          <p v-if="historyFailed" class="mt-2 text-sm text-fg-2" role="alert">
            {{ $t("detail.common.loadError") }}
          </p>
          <p v-else-if="!history" class="mt-2 text-sm text-fg-2" role="status">
            {{ $t("detail.common.loading") }}
          </p>
          <template v-else>
            <ul class="mt-1 divide-y divide-line-soft">
              <li
                v-for="row in historyRows"
                :key="row.key"
                class="flex gap-3.5 py-2.5 text-sm"
              >
                <span class="shrink-0 text-fg-2 tabular-nums">
                  {{ row.day }}
                </span>
                <span class="min-w-0 text-fg [overflow-wrap:anywhere]">
                  {{ row.text }}
                </span>
              </li>
            </ul>
            <p v-if="changes.unchanged" class="mt-2 text-[13px] text-fg-2">
              {{
                $t(
                  "googleIndex.history.unchanged",
                  { n: changes.unchanged },
                  changes.unchanged,
                )
              }}
            </p>
          </template>
        </div>
      </div>
    </template>
  </section>
</template>
