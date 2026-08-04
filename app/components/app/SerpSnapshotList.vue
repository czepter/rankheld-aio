<script setup lang="ts">
import { displayUrl } from "~/utils/prototype-format";
import type {
  SerpFeatureItem,
  SerpResultItem,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";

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
});

function formatSnapshotDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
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

type MergedRow =
  | { kind: "organic"; sort: number; item: SerpResultItem }
  | { kind: "feature"; sort: number; feature: SerpFeatureItem };

// featureItems carry a rank within their own block, not a page position, so
// organic rows sort by rankAbsolute where DataForSEO gave us one. Feature
// blocks sort just above the organic result they precede; ties break toward
// the feature so an AI overview lands above result 1 rather than below it.
const mergedRows = computed<MergedRow[]>(() => {
  const rows: MergedRow[] = props.snapshot.items.map((item) => ({
    kind: "organic",
    sort: (item.rankAbsolute ?? item.rank) * 2 + 1,
    item,
  }));

  for (const feature of props.snapshot.featureItems) {
    rows.push({
      kind: "feature",
      sort: (feature.rank ?? 0) * 2,
      feature,
    });
  }

  return rows.sort((a, b) => a.sort - b.sort);
});

const VISIBLE_LIMIT = 10;

const showAll = ref(false);

const visibleRows = computed(() =>
  showAll.value ? mergedRows.value : mergedRows.value.slice(0, VISIBLE_LIMIT),
);

const ownRowIsHidden = computed(
  () => props.snapshot.ownRank !== null && props.snapshot.ownRank > VISIBLE_LIMIT,
);

const ownRowId = "serp-snapshot-own-result";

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

    <ul class="divide-y divide-border">
      <li
        v-for="row in visibleRows"
        :key="`${row.kind}-${row.sort}`"
        class="flex gap-3 px-3 py-2 text-sm"
        :class="
          row.kind === 'feature'
            ? 'bg-secondary/40'
            : isOwnDomain(row.item.domain)
              ? 'bg-primary/5'
              : ''
        "
        :id="row.kind === 'organic' && isOwnDomain(row.item.domain) ? ownRowId : undefined"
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
      v-if="snapshot.items.length === 0"
      class="px-3 py-6 text-center text-xs text-muted-foreground"
    >
      {{ t("serp.detail.noSnapshot") }}
    </p>

    <div class="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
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
        v-if="mergedRows.length > VISIBLE_LIMIT"
        type="button"
        class="ml-auto text-xs font-medium text-primary transition-colors hover:text-primary/80"
        @click="showAll = !showAll"
      >
        {{ showAll ? $t("serp.detail.snapshot.showLess") : $t("serp.detail.snapshot.showAll", { count: mergedRows.length }) }}
      </button>
    </div>
  </div>
</template>
