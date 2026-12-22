<script setup lang="ts">
import { displayUrl } from "~/utils/prototype-format";
import { splitSnippetByHighlights } from "~/utils/serp-snippet";
import {
  DELTA_TONE_CLASS,
  deltaTone,
  formatCountDelta,
} from "~~/shared/utils/rh-delta";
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

const snippetSegments = computed(() =>
  splitSnippetByHighlights(
    props.item.description ?? "",
    props.item.highlighted ?? [],
  ),
);

const hasDetails = computed(
  () =>
    Boolean(props.item.breadcrumb) ||
    snippetSegments.value.length > 0 ||
    (props.item.links?.length ?? 0) > 0 ||
    Boolean(props.item.isFeaturedSnippet),
);

const title = computed(() => props.item.title || displayUrl(props.item.url));

/* The sign says it to the eye; the sentence says it to a screen reader. */
const deltaText = computed(() => {
  if (props.isNew || props.rankDelta === null || props.rankDelta === 0) {
    return null;
  }
  return t(
    props.rankDelta > 0
      ? "detail.keyword.serp.climbed"
      : "detail.keyword.serp.dropped",
    { count: Math.abs(props.rankDelta) },
  );
});
</script>

<template>
  <div
    class="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto_52px]"
  >
    <div class="min-w-0">
      <p class="truncate text-[14.5px] text-fg" :title="title">{{ title }}</p>
      <p class="mt-0.5 truncate font-mono text-xs text-fg-3" :title="item.url">
        {{ displayUrl(item.url) }}
      </p>
      <div class="flex flex-wrap items-start gap-x-4">
        <details v-if="hasDetails" class="mt-1 min-w-0 text-[12.5px]">
          <summary class="cursor-pointer text-fg-2 hover:text-fg">
            {{ t("detail.keyword.serp.details") }}
            <span class="sr-only">{{ title }}</span>
          </summary>
          <div class="mt-1 space-y-1">
            <p v-if="item.isFeaturedSnippet">
              <RhChip tone="blue">
                {{ t("serp.detail.snapshot.featuredSnippetTag") }}
              </RhChip>
            </p>
            <p v-if="item.breadcrumb" class="break-words text-fg-3">
              {{ item.breadcrumb }}
            </p>
            <p v-if="snippetSegments.length > 0" class="text-fg-2">
              <template v-for="(segment, index) in snippetSegments" :key="index"
                ><strong v-if="segment.bold" class="font-semibold text-fg">{{
                  segment.text
                }}</strong
                ><template v-else>{{ segment.text }}</template></template
              >
            </p>
            <ul
              v-if="item.links && item.links.length > 0"
              class="grid gap-x-4 gap-y-0.5 sm:grid-cols-2"
            >
              <li v-for="link in item.links" :key="link.url" class="truncate">
                <a
                  :href="link.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-blue-ink hover:underline"
                  >{{ link.title }}</a
                >
              </li>
            </ul>
          </div>
        </details>
        <AppCapabilityGate capability="project.write">
          <button
            v-if="canTrack && !isAggregatorDomain"
            type="button"
            class="mt-1 cursor-pointer text-[12.5px] text-blue-ink hover:underline"
            :aria-label="`${t('serp.detail.snapshot.trackCompetitor')}: ${item.domain}`"
            @click="$emit('track-competitor', item.domain)"
          >
            + {{ t("serp.detail.snapshot.trackCompetitor") }}
          </button>
          <span
            v-else-if="canTrack && isAggregatorDomain"
            class="mt-1 text-[12.5px] text-fg-3"
            >{{ t("serp.detail.snapshot.aggregatorDomain") }}</span
          >
        </AppCapabilityGate>
      </div>
    </div>

    <div
      class="col-start-1 flex min-w-0 flex-wrap gap-1.5 max-sm:row-start-2 sm:col-start-2 sm:justify-end"
    >
      <RhChip v-if="isOwn" tone="blue">
        {{ t("detail.keyword.serp.ownTag") }}
      </RhChip>
      <RhChip v-if="item.ownProfile" tone="blue" class="max-w-[180px]">
        <span class="truncate">{{
          t("serp.detail.snapshot.profileTag", { label: item.ownProfile.label })
        }}</span>
      </RhChip>
      <RhChip v-if="isCompetitor" class="max-w-[180px]">
        <span class="truncate">{{
          competitorLabel ?? t("serp.detail.snapshot.competitorTag")
        }}</span>
      </RhChip>
      <RhChip v-if="isNew">{{ t("serp.detail.snapshot.newBadge") }}</RhChip>
    </div>

    <span
      class="col-start-2 row-start-1 text-right text-[13.5px] sm:col-start-3"
    >
      <span v-if="isNew" class="text-fg-3">{{
        t("detail.keyword.serp.new")
      }}</span>
      <span
        v-else-if="rankDelta !== null"
        :class="DELTA_TONE_CLASS[deltaTone(rankDelta)]"
      >
        <span :aria-hidden="deltaText ? 'true' : undefined">{{
          formatCountDelta(rankDelta)
        }}</span>
        <span v-if="deltaText" class="sr-only">{{ deltaText }}</span>
      </span>
    </span>
  </div>
</template>
