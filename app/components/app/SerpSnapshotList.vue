<script setup lang="ts">
import {
  mergeSnapshotRows,
  ownRowIndex,
  windowByOrganicCount,
  type MergedRow,
} from "~/utils/serp-snapshot-merge";
import type {
  SerpFeatureFlag,
  SerpFeatureItem,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import {
  classifyPresence,
  findOwnBlockPosition,
} from "~~/shared/utils/serp-presence";

const props = defineProps<{ snapshot: SerpSnapshot }>();
defineEmits<{
  (e: "track-competitor", domain: string): void;
}>();
const { t } = useI18n();

type DomainAgg = { domain: string; count: number; own: boolean };

/* Domains that hold several results, plus the own one and every tracked
   competitor that is here at all. */
const domainAggregates = computed<DomainAgg[]>(() => {
  const counts = new Map<string, number>();
  for (const item of props.snapshot.items) {
    counts.set(item.domain, (counts.get(item.domain) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(
      ([domain, count]) =>
        count > 1 || isOwnDomain(domain) || isCompetitorDomain(domain),
    )
    .map(([domain, count]) => ({ domain, count, own: isOwnDomain(domain) }))
    .sort((a, b) => b.count - a.count);
});

// rank in the previous measured day, keyed by url — absent from the map
// means the url wasn't present at all (a genuinely new entry, not moved).
const previousRankByUrl = computed(() => {
  const map = new Map<string, number>();
  for (const item of props.snapshot.previousItems) {
    map.set(item.url, item.rank);
  }
  return map;
});

function rankDelta(url: string, currentRank: number): number | null {
  const previousRank = previousRankByUrl.value.get(url);
  return previousRank === undefined ? null : previousRank - currentRank;
}

function isNewSinceLastMeasurement(url: string): boolean {
  return (
    props.snapshot.previousMeasuredAt !== null &&
    !previousRankByUrl.value.has(url)
  );
}

// Matches [keyword].vue's ownedFeatures normalization. The exact-equality
// check this replaces called an own subdomain a competitor on the same page
// that counted it as owned in the features card.
const ownNeedle = computed(() =>
  props.snapshot.ownDomain.replace(/^www\./, "").toLowerCase(),
);

function isOwnDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const normalized = domain.replace(/^www\./, "").toLowerCase();
  return (
    normalized === ownNeedle.value || normalized.endsWith(`.${ownNeedle.value}`)
  );
}

// Same www/subdomain normalization as isOwnDomain, matched against every
// tracked competitor rather than a single own domain.
function matchedCompetitor(domain: string | null | undefined) {
  if (!domain) return null;
  const normalized = domain.replace(/^www\./, "").toLowerCase();
  return (
    props.snapshot.competitors.find((competitor) => {
      const needle = competitor.domain.replace(/^www\./, "").toLowerCase();
      return normalized === needle || normalized.endsWith(`.${needle}`);
    }) ?? null
  );
}

function isCompetitorDomain(domain: string | null | undefined): boolean {
  return matchedCompetitor(domain) !== null;
}

function competitorLabelFor(domain: string | null | undefined): string | null {
  return matchedCompetitor(domain)?.label ?? null;
}

// Same www/subdomain normalization as isOwnDomain/matchedCompetitor, checked
// against the shared blocklist — the suggestion endpoint filters these out
// too, so offering to track one here would just 409 or get silently dropped.
function isAggregatorDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const normalized = domain.replace(/^www\./, "").toLowerCase();
  return AGGREGATOR_DOMAIN_BLOCKLIST.some(
    (blocked) => normalized === blocked || normalized.endsWith(`.${blocked}`),
  );
}

// A row offers tracking only when it isn't the own domain and isn't already
// a tracked competitor (ranked or not — matchedCompetitor covers both).
function canTrackDomain(domain: string | null | undefined): boolean {
  return !isOwnDomain(domain) && !isCompetitorDomain(domain);
}

const snapshotDateFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  // Formatted in UTC, not the runtime's zone. measuredAt is a bare calendar
  // date parsed as UTC midnight, so formatting it locally would render the
  // previous day for anyone west of Greenwich — "2026-08-02" shows as
  // "1. Aug." at UTC-4.
  timeZone: "UTC",
});

function formatSnapshotDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  // measuredAt/previousMeasuredAt are bare "YYYY-MM-DD" dates (see
  // buildSnapshotFromRanking). Parse as explicit UTC midnight — a bare date
  // string parsed without a zone suffix would still be UTC per spec, but
  // appending it matches the pattern used elsewhere in the codebase
  // (extremeCaption in rankings/[keyword].vue) and guards against any
  // future change to a non-bare-date value.
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime())
    ? null
    : snapshotDateFormatter.format(parsed);
}

const measuredHeading = computed(() => {
  const date = formatSnapshotDate(props.snapshot.measuredAt);
  return date ? t("serp.detail.snapshot.measuredHeading", { date }) : null;
});

const comparisonCaption = computed(() => {
  const date = formatSnapshotDate(props.snapshot.previousMeasuredAt);
  return date
    ? t("serp.detail.snapshot.comparedTo", { date })
    : t("serp.detail.snapshot.noComparison");
});

// Merge + own-row-index logic lives in ~/utils/serp-snapshot-merge so it's
// behaviorally unit-testable without mounting this component (see
// app/utils/__tests__/serp-snapshot-merge.test.ts).
const mergedRows = computed<MergedRow[]>(() =>
  mergeSnapshotRows(props.snapshot),
);

// Counts actual results, not feature blocks — see windowByOrganicCount's doc
// comment. Used both for windowing and for the "show all N" count below, so
// that count never claims feature blocks as results either.
const organicCount = computed(
  () => mergedRows.value.filter((row) => row.kind === "organic").length,
);

const VISIBLE_LIMIT = 10;

const showAll = ref(false);

// The collapsed window, independent of the current showAll toggle — used to
// decide whether there's anything to expand at all (canShowMore) and
// whether the own row falls outside it (ownRowIsHidden), neither of which
// should flip just because the user is currently looking at the expanded
// view.
const collapsedWindow = computed(() =>
  windowByOrganicCount(mergedRows.value, VISIBLE_LIMIT),
);

// Windowed by organic-row count, not merged-row count: a plain
// slice(0, VISIBLE_LIMIT) can fill the entire default window with
// unpositioned SERP feature blocks and show zero organic results (see
// windowByOrganicCount's doc comment in ~/utils/serp-snapshot-merge).
const visibleRows = computed(() =>
  showAll.value ? mergedRows.value : collapsedWindow.value,
);

type OrganicRow = Extract<MergedRow, { kind: "organic" }>;

type FeatureGroupRow = {
  kind: "featureGroup";
  key: string;
  type: SerpFeatureFlag;
  items: SerpFeatureItem[];
};

// Every "feature" MergedRow is folded into a FeatureGroupRow below, so the
// grouped list only ever contains organic rows and groups — never a bare
// "feature" row — which is what lets the template narrow row.item safely
// in the v-else branch.
type DisplayRow = OrganicRow | FeatureGroupRow;

// Purely a render-time grouping — the sort/window logic above is untouched.
// mergeSnapshotRows still emits one row per SerpFeatureItem so the sort and
// windowByOrganicCount math sees every item individually; this pass folds
// consecutive same-type feature rows (e.g. three ai_overview citations)
// into a single group so they render as one block instead of three near-
// identical rows.
function groupFeatureRows(rows: readonly MergedRow[]): DisplayRow[] {
  const grouped: DisplayRow[] = [];
  for (const row of rows) {
    if (row.kind !== "feature") {
      grouped.push(row);
      continue;
    }
    const last = grouped[grouped.length - 1];
    if (
      last &&
      last.kind === "featureGroup" &&
      last.type === row.feature.type
    ) {
      last.items.push(row.feature);
      continue;
    }
    grouped.push({
      kind: "featureGroup",
      key: `group-${row.key}`,
      type: row.feature.type,
      items: [row.feature],
    });
  }
  return grouped;
}

const displayRows = computed<DisplayRow[]>(() =>
  groupFeatureRows(visibleRows.value),
);

const canShowMore = computed(
  () => collapsedWindow.value.length < mergedRows.value.length,
);

// Deliberately not a direct comparison of the organic-only ownRank against
// the window size — ownRank desyncs from the row's real position once any
// SERP feature block sorts ahead of it in the interleaved list. Must check
// the own row's actual index within mergedRows instead.
const ownRowIsHidden = computed(() => {
  const index = ownRowIndex(mergedRows.value, isOwnDomain);
  return index !== -1 && index >= collapsedWindow.value.length;
});

const ownRowId = "serp-snapshot-own-result";

// Stamped on the FIRST organic row matching the own domain only — a
// cannibalizing keyword can have several, and `id` must be unique per
// document.
const firstOwnRowKey = computed(() => {
  const row = mergedRows.value.find(
    (r) => r.kind === "organic" && isOwnDomain(r.item.domain),
  );
  return row?.key ?? null;
});

const ownOnlyInBlock = computed(
  () =>
    classifyPresence(
      props.snapshot.ownRank,
      findOwnBlockPosition(
        props.snapshot.featureItems,
        props.snapshot.ownDomain,
      ),
    ) === "block",
);

const showFooter = computed(
  () =>
    mergedRows.value.length > 0 &&
    ((ownRowIsHidden.value && !showAll.value) ||
      props.snapshot.ownRank === null ||
      canShowMore.value),
);

function jumpToOwnResult() {
  showAll.value = true;
  nextTick(() => {
    document.getElementById(ownRowId)?.scrollIntoView({ block: "center" });
  });
}
</script>

<template>
  <section class="min-w-0">
    <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h2 v-if="measuredHeading" class="text-[17px] font-medium text-fg">
        {{ measuredHeading }}
      </h2>
      <p class="text-[14.5px] text-fg-2">{{ comparisonCaption }}</p>
    </div>

    <ul
      v-if="domainAggregates.length > 0"
      class="mt-1 mb-3 flex flex-wrap gap-2"
    >
      <li v-for="agg in domainAggregates" :key="agg.domain" class="max-w-full">
        <RhChip :tone="agg.own ? 'blue' : 'neutral'" class="max-w-full">
          <span class="truncate">{{ agg.domain }} × {{ agg.count }}</span>
        </RhChip>
      </li>
    </ul>

    <ol v-if="mergedRows.length > 0">
      <li
        v-for="row in displayRows"
        :id="row.key === firstOwnRowKey ? ownRowId : undefined"
        :key="row.key"
        :class="
          row.kind === 'featureGroup'
            ? 'py-2 sm:pl-10'
            : isOwnDomain(row.item.domain)
              ? 'flex gap-3.5 rounded-md bg-blue/10 px-2.5 py-[11px] shadow-[inset_3px_0_0_var(--blue)]'
              : 'flex gap-3.5 border-b border-line-soft px-2.5 py-[11px]'
        "
      >
        <template v-if="row.kind === 'featureGroup'">
          <AppSerpFeatureBlock
            :type="row.type"
            :items="row.items"
            :ownership="snapshot.featureOwnership[row.type]"
            :is-own-domain="isOwnDomain"
          />
        </template>
        <template v-else>
          <span
            class="w-[26px] shrink-0 pt-0.5 text-right text-sm"
            :class="isOwnDomain(row.item.domain) ? 'text-fg' : 'text-fg-2'"
            >{{ row.item.rank }}</span
          >
          <AppSerpResultRow
            :item="row.item"
            :is-own="isOwnDomain(row.item.domain)"
            :is-competitor="isCompetitorDomain(row.item.domain)"
            :competitor-label="competitorLabelFor(row.item.domain)"
            :rank-delta="rankDelta(row.item.url, row.item.rank)"
            :is-new="isNewSinceLastMeasurement(row.item.url)"
            :can-track="canTrackDomain(row.item.domain)"
            :is-aggregator-domain="isAggregatorDomain(row.item.domain)"
            @track-competitor="$emit('track-competitor', $event)"
          />
        </template>
      </li>
    </ol>

    <p v-if="mergedRows.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ t("serp.detail.noSnapshot") }}
    </p>

    <div
      v-if="showFooter"
      class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2"
    >
      <button
        v-if="canShowMore"
        type="button"
        class="rh-link cursor-pointer text-[14.5px]"
        :aria-expanded="showAll"
        @click="showAll = !showAll"
      >
        {{
          showAll
            ? $t("serp.detail.snapshot.showLess")
            : $t(
                "serp.detail.snapshot.showAll",
                { count: organicCount },
                organicCount,
              )
        }}
      </button>
      <button
        v-if="ownRowIsHidden && !showAll"
        type="button"
        class="rh-link cursor-pointer text-[14.5px]"
        @click="jumpToOwnResult"
      >
        {{ $t("serp.detail.snapshot.jumpToOwn", { rank: snapshot.ownRank }) }}
      </button>
      <span v-else-if="snapshot.ownRank === null" class="text-sm text-fg-2">
        {{
          ownOnlyInBlock
            ? $t("serp.compareSites.inBlock")
            : $t("serp.detail.snapshot.ownNotRanking")
        }}
      </span>
    </div>
  </section>
</template>
