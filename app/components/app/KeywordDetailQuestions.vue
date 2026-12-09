<script setup lang="ts">
import type { SerpFeatureItem, SerpSnapshot } from "~~/shared/types/serp-rankings";
import { findOwnProfile } from "~~/shared/utils/own-profiles";
import { serpQuestions } from "~/utils/serp-snapshot-insights";

/* The "people also ask" questions of this SERP and who answers each. Whether
   the own page covers one is not judged: that needs the page text. */
const props = withDefaults(
  defineProps<{
    snapshot: SerpSnapshot;
    ownProfileUrls?: string[];
  }>(),
  { ownProfileUrls: () => [] },
);

const ownNeedle = computed(() =>
  props.snapshot.ownDomain.replace(/^www\./, "").toLowerCase(),
);

function isOwnSource(item: SerpFeatureItem): boolean {
  const domain = item.domain?.replace(/^www\./, "").toLowerCase();
  if (
    domain &&
    (domain === ownNeedle.value || domain.endsWith(`.${ownNeedle.value}`))
  ) {
    return true;
  }
  return (
    item.url !== null && findOwnProfile(item.url, props.ownProfileUrls) !== null
  );
}

const questions = computed(() => serpQuestions(props.snapshot, isOwnSource));
</script>

<template>
  <RhRowList v-if="questions.length > 0" :title="$t('serp.detail.questions.title')">
    <ul class="divide-y divide-line-soft">
      <li v-for="item in questions" :key="item.question" class="py-2.5">
        <p class="text-sm text-fg">{{ item.question }}</p>
        <div
          v-if="item.source || item.own"
          class="mt-1 flex items-center justify-between gap-3 text-[13px] text-fg-3"
        >
          <span class="min-w-0 truncate">{{ item.source }}</span>
          <RhChip v-if="item.own" tone="blue">{{
            $t("serp.detail.questions.you")
          }}</RhChip>
        </div>
      </li>
    </ul>
  </RhRowList>
</template>
