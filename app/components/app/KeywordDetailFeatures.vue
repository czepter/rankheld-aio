<script setup lang="ts">
import type {
  KeywordRankingDetail,
  SerpFeatureFlag,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import { ownedSerpFeatures } from "~/utils/keyword-detail-match";
import { serpFeatureLabel } from "~/utils/serp-feature-labels";

const props = defineProps<{
  detail: KeywordRankingDetail;
  snapshot: SerpSnapshot | null;
}>();

const SERP_FEATURE_FLAGS: SerpFeatureFlag[] = [
  "featured_snippet",
  "people_also_ask",
  "local_pack",
  "map",
  "knowledge_graph",
  "images",
  "video",
  "shopping",
  "top_stories",
  "ai_overview",
  "sitelinks",
  "compare_sites",
  "paid",
];

const showAbsentFeatures = ref(false);

/* Ads: older rows only have them in the stored item types, which the
   snapshot already folded into `adsPresent`. */
const hasFeature = (flag: SerpFeatureFlag) =>
  props.detail.features.includes(flag) ||
  (flag === "paid" && Boolean(props.snapshot?.adsPresent));

/* What costs clicks above the list is always named, present or not. */
const ALWAYS_NAMED: SerpFeatureFlag[] = ["ai_overview", "paid"];

const presentFeatures = computed(() =>
  SERP_FEATURE_FLAGS.filter(hasFeature),
);
const namedAbsentFeatures = computed(() =>
  ALWAYS_NAMED.filter((flag) => !hasFeature(flag)),
);
const absentFeatures = computed(() =>
  SERP_FEATURE_FLAGS.filter(
    (flag) => !hasFeature(flag) && !ALWAYS_NAMED.includes(flag),
  ),
);

// Ownership comes from the snapshot's per-feature-item breakdown when
// available (feature_items — rows measured before that extraction existed
// have no ownership data, so a present-but-unowned feature there just means
// "unknown", not "not owned"). Falls back to plain presence.
const featureState = (flag: SerpFeatureFlag) =>
  props.snapshot?.featureOwnership[flag] ?? "present";

const ownedFeatures = computed(() =>
  props.snapshot ? ownedSerpFeatures(props.snapshot) : [],
);
</script>

<template>
  <RhRowList :title="$t('serp.detail.featuresTitle')">
    <div class="py-2.5">
      <div class="flex flex-wrap gap-2">
        <AppSerpFeatureBadge
          v-for="flag in presentFeatures"
          :key="flag"
          :feature="flag"
          :ownership="featureState(flag)"
        />
        <AppSerpFeatureBadge
          v-for="flag in namedAbsentFeatures"
          :key="`named-${flag}`"
          :feature="flag"
          ownership="absent"
        />
        <button
          v-if="absentFeatures.length > 0"
          type="button"
          class="h-6 cursor-pointer rounded-full bg-raised px-2.5 text-[12.5px] text-fg-3 hover:text-fg"
          :aria-expanded="showAbsentFeatures"
          @click="showAbsentFeatures = !showAbsentFeatures"
        >
          {{
            showAbsentFeatures
              ? $t("detail.common.showLess")
              : $t("serp.detail.absentFeatures", {
                  count: absentFeatures.length,
                })
          }}
        </button>
        <AppSerpFeatureBadge
          v-for="flag in showAbsentFeatures ? absentFeatures : []"
          :key="`absent-${flag}`"
          :feature="flag"
          ownership="absent"
        />
      </div>
      <p v-if="ownedFeatures.length > 0" class="mt-2 text-[13.5px] text-fg-2">
        {{ $t("serp.detail.ownedFeaturesLabel") }}:
        <span class="text-fg">
          {{
            ownedFeatures
              .map(([flag, rank]) =>
                rank === null
                  ? serpFeatureLabel($t, flag)
                  : `${serpFeatureLabel($t, flag)} (${$t("serp.detail.ownedFeatureRank", { rank })})`,
              )
              .join(", ")
          }}
        </span>
      </p>
      <!-- Only a measured SERP with item data can say "in none". -->
      <p
        v-else-if="snapshot && snapshot.featureItems.length > 0"
        class="mt-2 text-[13.5px] text-fg-2"
      >
        {{ $t("detail.keyword.rail.noOwnFeature") }}
      </p>
    </div>
  </RhRowList>
</template>
