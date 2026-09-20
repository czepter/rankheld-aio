<script setup lang="ts">
import { displayUrl, formatTrendChange } from "~/utils/prototype-format";
import { splitSnippetByHighlights } from "~/utils/serp-snippet";
import type { SerpResultItem } from "~~/shared/types/serp-rankings";

const props = defineProps<{
  item: SerpResultItem;
  isOwn: boolean;
  isCompetitor: boolean;
  competitorLabel: string | null;
  rankDelta: number | null;
  isNew: boolean;
  /** true when this row is neither the own domain nor an already-tracked competitor. */
  canTrack: boolean;
  /** true when the domain is on AGGREGATOR_DOMAIN_BLOCKLIST — tracking is disabled, not offered. */
  isAggregatorDomain: boolean;
}>();

defineEmits<{
  (e: "track-competitor", domain: string): void;
}>();

const { t } = useI18n();

// A one-letter favicon stand-in — real favicons aren't part of the captured
// payload, so the initial is the closest visual anchor without fetching
// third-party images.
const faviconInitial = computed(() =>
  (props.item.domain.replace(/^www\./, "").charAt(0) || "?").toUpperCase(),
);

const snippetSegments = computed(() =>
  splitSnippetByHighlights(
    props.item.description ?? "",
    props.item.highlighted ?? [],
  ),
);
</script>

<template>
  <div class="min-w-0 flex-1 space-y-0.5">
    <div class="flex flex-wrap items-center gap-2">
      <span
        class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-secondary text-[9px] font-semibold text-muted-foreground"
        aria-hidden="true"
        >{{ faviconInitial }}</span
      >
      <span class="truncate text-xs text-muted-foreground">{{
        item.domain
      }}</span>
      <span
        v-if="isOwn"
        class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
        >{{ t("serp.detail.ownDomainTag") }}</span
      >
      <span
        v-if="isCompetitor"
        class="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
        >{{ competitorLabel ?? t("serp.detail.snapshot.competitorTag") }}</span
      >
      <span
        v-if="isNew"
        class="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
        >{{ t("serp.detail.snapshot.newBadge") }}</span
      >
      <span
        v-else-if="rankDelta !== null && rankDelta !== 0"
        class="shrink-0 font-mono text-[11px] tabular-nums"
        :class="rankDelta > 0 ? 'text-success' : 'text-destructive'"
        >{{ formatTrendChange(rankDelta) }}</span
      >
      <button
        v-if="canTrack && !isAggregatorDomain"
        type="button"
        class="ml-auto shrink-0 text-[11px] font-medium text-primary transition-colors hover:text-primary/80"
        @click="$emit('track-competitor', item.domain)"
      >
        + {{ t("serp.detail.snapshot.trackCompetitor") }}
      </button>
      <span
        v-else-if="canTrack && isAggregatorDomain"
        class="ml-auto shrink-0 text-[11px] text-muted-foreground"
        >{{ t("serp.detail.snapshot.aggregatorDomain") }}</span
      >
    </div>
    <p
      v-if="item.breadcrumb"
      class="truncate text-[11px] text-muted-foreground/70"
    >
      {{ item.breadcrumb }}
    </p>
    <p class="flex items-center gap-1.5">
      <span
        v-if="item.isFeaturedSnippet"
        class="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
        >{{ t("serp.detail.snapshot.featuredSnippetTag") }}</span
      >
      <span class="truncate font-medium text-foreground">{{
        item.title || displayUrl(item.url)
      }}</span>
    </p>
    <p class="truncate text-xs text-muted-foreground">
      {{ displayUrl(item.url) }}
    </p>
    <p
      v-if="snippetSegments.length > 0"
      class="line-clamp-2 text-xs text-muted-foreground"
    >
      <template v-for="(segment, index) in snippetSegments" :key="index"
        ><strong v-if="segment.bold" class="font-semibold text-foreground">{{
          segment.text
        }}</strong
        ><template v-else>{{ segment.text }}</template></template
      >
    </p>
    <ul
      v-if="item.links && item.links.length > 0"
      class="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5"
    >
      <li v-for="link in item.links" :key="link.url" class="truncate">
        <a
          :href="link.url"
          target="_blank"
          rel="noopener noreferrer"
          class="text-xs text-primary hover:underline"
          >{{ link.title }}</a
        >
      </li>
    </ul>
  </div>
</template>
