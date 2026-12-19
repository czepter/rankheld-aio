<script setup lang="ts">
import { percentSign } from "~~/shared/utils/locale-tag";
import { milestoneSteps } from "~/utils/milestones";
import type { MilestoneTrack } from "~~/shared/types/milestones";

/* Every track as a row of medals joined by a line: reached ones with their
   day, the next one as a progress ring, the rest as outlines. */
defineProps<{ tracks: MilestoneTrack[] }>();

const { t, locale } = useI18n();

const rows = (track: MilestoneTrack, short: boolean) =>
  milestoneSteps(track, locale.value, short);

const caption = (
  step: ReturnType<typeof milestoneSteps>[number],
  full: string,
) =>
  step.kind === "done"
    ? t("milestones.level.done", { level: step.label, date: full })
    : step.kind === "next"
      ? t("milestones.level.next", {
          level: step.label,
          percent: step.percent,
        })
      : t("milestones.level.later", { level: step.label });
</script>

<template>
  <RhCard class="divide-y divide-line-soft py-0!">
    <section
      v-for="track in tracks"
      :key="track.key"
      class="grid gap-3.5 py-5 xl:grid-cols-[230px_minmax(0,1fr)] xl:items-center"
      :data-track="track.key"
    >
      <h3 class="text-[15px] font-medium text-fg">
        {{ t(`milestones.tracks.${track.key}.row`) }}
      </h3>
      <ol class="grid grid-cols-7">
        <li
          v-for="(step, index) in rows(track, false)"
          :key="step.value"
          class="relative flex flex-col items-center gap-1.5 text-[11px] whitespace-nowrap xl:text-[12.5px]"
          :class="step.kind === 'later' ? 'text-fg-3' : 'text-fg-2'"
          :data-kind="step.kind"
        >
          <!-- The line to the medal before, from rim to rim so it never
               crosses a label; ahead of the next level it fills up to the
               share reached. -->
          <span
            v-if="index > 0"
            class="absolute top-[17px] right-[calc(50%+18px)] h-0.5 w-[calc(100%-36px)] xl:top-[21px] xl:right-[calc(50%+22px)] xl:w-[calc(100%-44px)]"
            :class="step.kind === 'done' ? 'bg-amber/70' : 'bg-line'"
            :style="
              step.kind === 'next'
                ? {
                    background: `linear-gradient(90deg, var(--blue) ${step.percent}%, var(--line) ${step.percent}%)`,
                  }
                : undefined
            "
            aria-hidden="true"
          />
          <AppMilestoneMedal
            :label="step.label"
            :kind="step.kind"
            :percent="step.percent"
            class="relative z-1 size-9 rounded-full bg-card xl:size-11"
          />
          <span class="sr-only">{{ caption(step, step.date) }}</span>
          <span v-if="step.kind === 'done'" aria-hidden="true">
            <span class="xl:hidden">{{ rows(track, true)[index]!.date }}</span>
            <span class="hidden xl:inline">{{ step.date }}</span>
          </span>
          <span v-else-if="step.kind === 'next'" aria-hidden="true">
            {{ step.percent }}{{ percentSign(locale) }}
          </span>
          <span v-else aria-hidden="true">&nbsp;</span>
        </li>
      </ol>
    </section>
  </RhCard>
</template>
