<script setup lang="ts">
import type {
  KeywordRankingDetail,
  SerpFeatureItem,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import type { PaaLookupParams } from "~~/shared/types/paa-lookup";
import { isOwnSerpSource } from "~~/shared/utils/own-profiles";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import { useResearchHistory } from "~/composables/useResearchHistory";
import { formatDay } from "~/utils/research-ui";
import { serpQuestions } from "~/utils/serp-snapshot-insights";

/* The "people also ask" questions of this SERP and who answers each. Whether
   the own page covers one is not judged: that needs the page text. The paid
   lookup that names the sources lives on Recherche › Fragen; a stored one for
   this keyword opens from here. */
const props = withDefaults(
  defineProps<{
    snapshot: SerpSnapshot;
    ownProfileUrls?: string[];
    projectId: string;
    detail: Pick<
      KeywordRankingDetail,
      "keyword" | "device" | "locationCode" | "languageCode"
    >;
  }>(),
  { ownProfileUrls: () => [] },
);

const { locale } = useI18n();
const localePath = useLocalePath();

function isOwnSource(item: SerpFeatureItem): boolean {
  return isOwnSerpSource(item, props.snapshot.ownDomain, props.ownProfileUrls);
}

const questions = computed(() => serpQuestions(props.snapshot, isOwnSource));

const history = useResearchHistory(props.projectId, "paa");
/* The newest lookup of this keyword in this market and on this device. */
const stored = computed(() =>
  history.searches.value.find((entry) => {
    const params = entry.params as PaaLookupParams;
    return (
      params.keyword === normalizeSerpKeyword(props.detail.keyword) &&
      params.locationCode === props.detail.locationCode &&
      params.languageCode === props.detail.languageCode &&
      params.device === props.detail.device
    );
  }),
);

const base = computed(() =>
  localePath(`/project/${props.projectId}/research/questions`),
);
const fetchLink = computed(() => {
  const query = new URLSearchParams({
    keyword: props.detail.keyword,
    locationCode: String(props.detail.locationCode),
    languageCode: props.detail.languageCode,
    device: props.detail.device,
  });
  return `${base.value}?${query.toString()}`;
});
</script>

<template>
  <RhRowList
    v-if="questions.length > 0"
    :title="$t('serp.detail.questions.title')"
  >
    <template v-if="!stored" #actions>
      <AppCapabilityGate capability="project.spend">
        <NuxtLink :to="fetchLink" class="rh-link text-[14.5px]">
          {{ $t("serp.detail.questions.fetch") }}
        </NuxtLink>
      </AppCapabilityGate>
    </template>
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
    <div v-if="stored" class="py-2.5" data-stored-lookup>
      <p class="text-[15px] text-fg">
        {{ $t("serp.detail.questions.stored", { count: stored.resultRows }) }}
      </p>
      <p class="mt-0.5 text-[13.5px] text-fg-2">
        {{ formatDay(stored.lastRunAt, locale) }} ·
        <NuxtLink
          class="rh-link"
          :to="`${base}?search=${encodeURIComponent(stored.cuid)}`"
          >{{ $t("serp.detail.questions.open") }}</NuxtLink
        >
      </p>
    </div>
  </RhRowList>
</template>
