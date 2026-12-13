<script setup lang="ts">
import type {
  KeywordRankingDetail,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import {
  blockPresence,
  SERP_BLOCKS,
  type SerpBlock,
  type SerpBlockPresence,
} from "~~/shared/utils/serp-blocks";

/* "Auf dieser SERP": one figure per block on the newest measured page. */
const props = defineProps<{
  snapshot: SerpSnapshot;
  ownProfileUrls: readonly string[];
  businessName: string | null;
  /** Day counts of the selected range for the AI overview. */
  aiOverviewDays: KeywordRankingDetail["aiOverview"] | null;
}>();

const { t } = useI18n();

/* These blocks hold a ranked list, so the own spot in it says something. */
const RANKED: SerpBlock[] = ["local_pack", "compare_sites"];

function value(block: SerpBlock, presence: SerpBlockPresence) {
  if (presence.state === "unknown") return "–";
  if (presence.state === "out") return t("serpBlocks.detail.out");
  if (block === "ai_overview") return t("serpBlocks.detail.cited");
  const place = presence.places[0];
  if (RANKED.includes(block) && place !== undefined) {
    return t("serpBlocks.detail.place", { place });
  }
  return t("serpBlocks.detail.count", {
    count: Math.max(1, presence.places.length),
  });
}

function note(block: SerpBlock, presence: SerpBlockPresence) {
  if (presence.state === "unknown") {
    return block === "local_pack" && !props.businessName
      ? t("serpBlocks.detail.noBusinessName")
      : t("serpBlocks.state.unknown");
  }
  const days = props.aiOverviewDays;
  if (block === "ai_overview" && days && days.onPageDays > 0) {
    return t("serpBlocks.detail.aiDays", {
      on: days.ownDays,
      total: days.onPageDays,
    });
  }
  const entries = t(
    "serpBlocks.detail.entries",
    { count: presence.entries },
    presence.entries,
  );
  return presence.state === "in" &&
    !RANKED.includes(block) &&
    block !== "ai_overview" &&
    presence.places.length > 0
    ? t("serpBlocks.detail.places", {
        places: presence.places.join(", "),
        entries,
      })
    : entries;
}

const tiles = computed(() => {
  const identity = {
    domain: props.snapshot.ownDomain,
    profileUrls: props.ownProfileUrls,
    businessName: props.businessName,
  };
  return SERP_BLOCKS.flatMap((block) => {
    const presence = blockPresence(block, props.snapshot, identity);
    if (presence.state === "none") return [];
    return [
      {
        block,
        state: presence.state,
        value: value(block, presence),
        note: note(block, presence),
      },
    ];
  });
});
</script>

<template>
  <section v-if="tiles.length > 0" data-keyword-blocks>
    <h2 class="mb-3 text-[17px] font-medium text-fg">
      {{ $t("serpBlocks.detail.title") }}
    </h2>
    <dl
      class="grid grid-cols-2 gap-y-4 rounded-xl bg-card py-4 shadow-card md:grid-cols-3 xl:grid-cols-6"
    >
      <div
        v-for="tile in tiles"
        :key="tile.block"
        class="min-w-0 px-[22px]"
        :data-block="tile.block"
      >
        <dt class="flex items-center gap-1.5 text-[13.5px] text-fg-2">
          <AppSerpBlockMark :state="tile.state" />
          <span class="truncate">{{
            $t(`serpBlocks.name.${tile.block}`)
          }}</span>
        </dt>
        <dd class="mt-1.5 text-[21px] leading-tight font-medium text-fg">
          {{ tile.value }}
        </dd>
        <dd class="mt-0.5 text-[13px] text-fg-3">{{ tile.note }}</dd>
      </div>
    </dl>
  </section>
</template>
