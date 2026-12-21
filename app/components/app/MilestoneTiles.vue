<script setup lang="ts">
import { milestoneTile } from "~/utils/milestones";
import type { MilestoneKey, MilestoneTrack } from "~~/shared/types/milestones";

/* One card with the five tracks as tiles. A track with data opens its panel
   below. One without a source shows a dash and a way to get data; one whose
   source has not delivered yet shows a dash and where to follow it. */
const props = defineProps<{ tracks: MilestoneTrack[]; projectId: string }>();

const selected = defineModel<MilestoneKey | null>("selected", {
  required: true,
});

const { t, locale } = useI18n();
const localePath = useLocalePath();

const tiles = computed(() =>
  props.tracks.map((track) => ({
    track,
    label: t(`milestones.tracks.${track.key}.tile`),
    view: milestoneTile(track, t, locale.value),
  })),
);
const open = computed(
  () =>
    props.tracks.find(
      (track) => track.key === selected.value && track.state === "ready",
    ) ?? null,
);

const toggle = (key: MilestoneKey) => {
  selected.value = selected.value === key ? null : key;
};

const isSearchConsole = (key: MilestoneKey) =>
  key === "clicks" || key === "impressions";

/** Where a track without a source sends the reader. */
const fix = (key: MilestoneKey) =>
  isSearchConsole(key)
    ? {
        to: localePath(`/project/${props.projectId}/gsc-select`),
        text: t("milestones.connect"),
      }
    : {
        to: localePath(`/project/${props.projectId}/serp-tracking/keywords`),
        text: t("milestones.addKeywords"),
      };

/** Where a track without data yet shows why, and what the state says. */
const progress = (track: MilestoneTrack) => {
  const searchConsole = isSearchConsole(track.key);
  return {
    to: localePath(
      searchConsole
        ? `/project/${props.projectId}/settings/search-console`
        : `/project/${props.projectId}/serp-tracking/keywords`,
    ),
    text: t(
      track.issue
        ? `milestones.pending.${track.issue}`
        : searchConsole
          ? "milestones.pending.searchConsole"
          : "milestones.pending.keywords",
    ),
  };
};
</script>

<template>
  <RhDetailKpiStrip :cells="tracks.length">
    <template #cells>
      <RhKpi
        v-for="tile in tiles"
        :key="tile.track.key"
        :label="tile.label"
        :value="tile.view.value"
        :unit="tile.view.unit"
        :selectable="tile.track.state === 'ready'"
        :selected="tile.track.key === selected"
        :select-label="t('milestones.show', { label: tile.label })"
        @select="toggle(tile.track.key)"
      >
        <template #note>
          <AppCapabilityGate
            v-if="tile.track.state === 'missing'"
            :capability="
              isSearchConsole(tile.track.key)
                ? 'google.connect'
                : 'project.spend'
            "
          >
            <NuxtLink :to="fix(tile.track.key).to" class="rh-link">
              {{ fix(tile.track.key).text }}
            </NuxtLink>
            <template #locked>{{ "\u00a0" }}</template>
          </AppCapabilityGate>
          <NuxtLink
            v-else-if="tile.track.state === 'pending'"
            :to="progress(tile.track).to"
            class="rh-link"
          >
            {{ progress(tile.track).text }}
          </NuxtLink>
          <template v-else>{{ tile.view.note ?? "\u00a0" }}</template>
        </template>
        <RhMeter
          v-if="tile.view.meter !== null"
          class="mt-3"
          :pct="tile.view.meter"
        />
        <span v-else class="mt-3 block h-1.5" aria-hidden="true" />
      </RhKpi>
    </template>
    <AppMilestonePanel v-if="open" :track="open" />
  </RhDetailKpiStrip>
</template>
