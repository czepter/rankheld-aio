<script setup lang="ts">
import type { RecommendationRule } from "~~/shared/types/recommendations";
import { ruleHasSentence, ruleParams } from "~/utils/recommendations";

/* One "Beheben" or "Aufräumen" row: what is wrong, how big, one link. */
const props = defineProps<{ rule: RecommendationRule; projectId: string }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();

const prefix = computed(() => `recommendations.rules.${props.rule.key}`);
const plural = computed(() => (props.rule.count === 1 ? "one" : "other"));
const number = (value: number) =>
  new Intl.NumberFormat(locale.value).format(value);

const title = computed(() =>
  t(`${prefix.value}.title.${plural.value}`, {
    count: number(props.rule.count),
  }),
);
const sentence = computed(() =>
  ruleHasSentence(props.rule)
    ? t(`${prefix.value}.sentence`, ruleParams(props.rule, locale.value))
    : null,
);
const to = computed(() =>
  localePath(`/project/${props.projectId}${props.rule.path}`),
);
</script>

<template>
  <li
    class="grid grid-cols-[10px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5 border-b border-line-soft px-1 py-3.5 md:grid-cols-[10px_minmax(0,1fr)_110px_90px_130px_160px]"
  >
    <span
      class="size-2 rounded-full"
      :class="rule.section === 'fix' ? 'bg-red' : 'bg-fg-3'"
      aria-hidden="true"
    />
    <div class="min-w-0">
      <p class="text-[15px] text-fg">{{ title }}</p>
      <p v-if="sentence" class="mt-[3px] text-[13.5px] break-words text-fg-2">
        {{ sentence }}
      </p>
    </div>
    <span
      class="col-start-2 inline-flex h-6 w-fit items-center rounded-full bg-raised px-2.5 text-[12.5px] whitespace-nowrap text-fg-2 md:col-start-auto"
    >
      {{ t(`recommendations.sources.${rule.source}`) }}
    </span>
    <p
      class="col-start-2 text-[15px] tabular-nums md:col-start-auto md:text-right"
    >
      {{ number(rule.count) }}
      <small class="block text-[12.5px] text-fg-3">{{
        t(`${prefix}.unit.${plural}`)
      }}</small>
    </p>
    <p
      class="col-start-2 text-[15px] tabular-nums md:col-start-auto md:text-right"
    >
      <template v-if="rule.clicksAtStake !== null">
        {{ number(rule.clicksAtStake) }}
        <small class="block text-[12.5px] text-fg-3">{{
          t("recommendations.rules.clicks")
        }}</small>
      </template>
      <template v-else>
        <span class="text-fg-3" aria-hidden="true">{{
          t("recommendations.rules.noClicks")
        }}</span>
        <small class="block text-[12.5px] text-fg-3">&nbsp;</small>
      </template>
    </p>
    <div class="col-start-2 md:col-start-auto md:justify-self-end">
      <RhButton variant="secondary" :to="to">{{
        t(`${prefix}.action`)
      }}</RhButton>
    </div>
  </li>
</template>
