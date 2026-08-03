<script setup lang="ts">
import { displayUrl } from "~/utils/prototype-format";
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
</script>

<template>
  <div>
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
        v-for="item in snapshot.items"
        :key="`${item.rank}-${item.url}`"
        class="flex gap-3 px-3 py-2 text-sm"
        :class="item.domain === snapshot.ownDomain ? 'bg-primary/5' : ''"
      >
        <span class="w-8 shrink-0 pt-0.5 font-mono tabular-nums text-xs text-muted-foreground">{{
          item.rank
        }}</span>
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex items-center gap-2">
            <span class="truncate font-medium text-foreground">{{ item.title || displayUrl(item.url) }}</span>
            <span
              v-if="item.domain === snapshot.ownDomain"
              class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
            >{{ $t("serp.detail.ownDomainTag") }}</span>
            <span
              v-if="isNewSinceLastMeasurement(item.url)"
              class="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
            >{{ $t("serp.detail.snapshot.newBadge") }}</span>
            <span
              v-else-if="rankDelta(item.url, item.rank) !== null && rankDelta(item.url, item.rank) !== 0"
              class="shrink-0 font-mono text-[11px] tabular-nums"
              :class="(rankDelta(item.url, item.rank) as number) > 0 ? 'text-success' : 'text-destructive'"
            >{{ (rankDelta(item.url, item.rank) as number) > 0 ? "+" : "" }}{{ rankDelta(item.url, item.rank) }}</span>
          </div>
          <p class="truncate text-xs text-muted-foreground">{{ displayUrl(item.url) }}</p>
          <p v-if="item.breadcrumb" class="truncate text-[11px] text-muted-foreground/70">{{ item.breadcrumb }}</p>
          <p v-if="item.description" class="line-clamp-2 text-xs text-muted-foreground">{{ item.description }}</p>
        </div>
      </li>
    </ul>

    <p
      v-if="snapshot.items.length === 0"
      class="px-3 py-6 text-center text-xs text-muted-foreground"
    >
      {{ t("serp.detail.noSnapshot") }}
    </p>
  </div>
</template>
