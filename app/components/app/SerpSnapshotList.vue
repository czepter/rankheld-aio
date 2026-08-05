<script setup lang="ts">
import { displayUrl } from "~/utils/prototype-format";
import {
  mergeSnapshotRows,
  ownRowIndex,
  windowByOrganicCount,
  type MergedRow,
} from "~/utils/serp-snapshot-merge";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";

const props = defineProps<{ snapshot: SerpSnapshot }>();
const { t } = useI18n();

type DomainAgg = { domain: string; count: number };

const domainAggregates = computed<DomainAgg[]>(() => {
  const counts = new Map<string, number>();
  for (const item of props.snapshot.items) {
    counts.set(item.domain, (counts.get(item.domain) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([domain, count]) => ({ domain, count }))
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
  return normalized === ownNeedle.value || normalized.endsWith(`.${ownNeedle.value}`);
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
  return Number.isNaN(parsed.getTime()) ? null : snapshotDateFormatter.format(parsed);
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
const mergedRows = computed<MergedRow[]>(() => mergeSnapshotRows(props.snapshot));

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
const collapsedWindow = computed(() => windowByOrganicCount(mergedRows.value, VISIBLE_LIMIT));

// Windowed by organic-row count, not merged-row count: a plain
// slice(0, VISIBLE_LIMIT) can fill the entire default window with
// unpositioned SERP feature blocks and show zero organic results (see
// windowByOrganicCount's doc comment in ~/utils/serp-snapshot-merge).
const visibleRows = computed(() => (showAll.value ? mergedRows.value : collapsedWindow.value));

const canShowMore = computed(() => collapsedWindow.value.length < mergedRows.value.length);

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
  <div>
    <div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-3 py-2">
      <h3 v-if="measuredHeading" class="text-sm font-semibold">{{ measuredHeading }}</h3>
      <p class="text-xs text-muted-foreground">{{ comparisonCaption }}</p>
    </div>

    <div
      v-if="domainAggregates.length > 0"
      class="flex flex-wrap gap-1.5 border-b border-border px-3 py-2"
    >
      <span
        v-for="agg in domainAggregates"
        :key="agg.domain"
        class="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground"
      >
        {{ agg.domain }} × {{ agg.count }}
      </span>
    </div>

    <ul v-if="mergedRows.length > 0" class="divide-y divide-border">
      <li
        v-for="row in visibleRows"
        :id="row.key === firstOwnRowKey ? ownRowId : undefined"
        :key="row.key"
        class="flex gap-3 px-3 py-2 text-sm"
        :class="
          row.kind === 'feature'
            ? 'bg-secondary/40'
            : isOwnDomain(row.item.domain)
              ? 'bg-primary/5'
              : ''
        "
      >
        <template v-if="row.kind === 'feature'">
          <span class="w-8 shrink-0 pt-0.5 font-mono tabular-nums text-xs text-muted-foreground">—</span>
          <div class="min-w-0 flex-1 space-y-0.5">
            <div class="flex items-center gap-2">
              <span class="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{{
                $t("serp.detail.snapshot.featureBlock")
              }}</span>
              <span class="truncate font-medium text-foreground">{{ row.feature.title || row.feature.type }}</span>
            </div>
            <p v-if="row.feature.domain" class="truncate text-xs text-muted-foreground">{{ row.feature.domain }}</p>
          </div>
        </template>
        <template v-else>
          <span class="w-8 shrink-0 pt-0.5 font-mono tabular-nums text-xs text-muted-foreground">{{
            row.item.rank
          }}</span>
          <div class="min-w-0 flex-1 space-y-0.5">
            <div class="flex items-center gap-2">
              <span class="truncate font-medium text-foreground">{{ row.item.title || displayUrl(row.item.url) }}</span>
              <span
                v-if="isOwnDomain(row.item.domain)"
                class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
              >{{ $t("serp.detail.ownDomainTag") }}</span>
              <span
                v-if="isNewSinceLastMeasurement(row.item.url)"
                class="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
              >{{ $t("serp.detail.snapshot.newBadge") }}</span>
              <span
                v-else-if="rankDelta(row.item.url, row.item.rank) !== null && rankDelta(row.item.url, row.item.rank) !== 0"
                class="shrink-0 font-mono text-[11px] tabular-nums"
                :class="(rankDelta(row.item.url, row.item.rank) as number) > 0 ? 'text-success' : 'text-destructive'"
              >{{ (rankDelta(row.item.url, row.item.rank) as number) > 0 ? "+" : "" }}{{ rankDelta(row.item.url, row.item.rank) }}</span>
            </div>
            <p class="truncate text-xs text-muted-foreground">{{ displayUrl(row.item.url) }}</p>
            <p v-if="row.item.breadcrumb" class="truncate text-[11px] text-muted-foreground/70">{{ row.item.breadcrumb }}</p>
            <p v-if="row.item.description" class="line-clamp-2 text-xs text-muted-foreground">{{ row.item.description }}</p>
          </div>
        </template>
      </li>
    </ul>

    <p
      v-if="mergedRows.length === 0"
      class="px-3 py-6 text-center text-xs text-muted-foreground"
    >
      {{ t("serp.detail.noSnapshot") }}
    </p>

    <div v-if="showFooter" class="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
      <button
        v-if="ownRowIsHidden && !showAll"
        type="button"
        class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
        @click="jumpToOwnResult"
      >
        {{ $t("serp.detail.snapshot.jumpToOwn", { rank: snapshot.ownRank }) }}
      </button>
      <span v-else-if="snapshot.ownRank === null" class="text-xs text-muted-foreground">
        {{ $t("serp.detail.snapshot.ownNotRanking") }}
      </span>
      <button
        v-if="canShowMore"
        type="button"
        class="ml-auto text-xs font-medium text-primary transition-colors hover:text-primary/80"
        @click="showAll = !showAll"
      >
        {{ showAll ? $t("serp.detail.snapshot.showLess") : $t("serp.detail.snapshot.showAll", { count: organicCount }) }}
      </button>
    </div>
  </div>
</template>
