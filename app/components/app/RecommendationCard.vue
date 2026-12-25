<script setup lang="ts">
import type { RecommendationCard } from "~~/shared/types/recommendations";
import { projectKeywordQueryPath } from "~~/shared/utils/project-keyword-query-paths";
import {
  CWV_TONE,
  cardProgress,
  cardSummary,
  nextCheckKey,
  pagePath,
  possibleClicksLabel,
  formatDayMonth,
  stepParams,
  stepVariant,
} from "~/utils/recommendations";
import { unknownRankText } from "~/utils/unknown-rank";

/*
 * One page: a button header with the summary, the four sources that know
 * about it, and the steps. Steps tick themselves; nothing here marks one done.
 */
const props = defineProps<{
  card: RecommendationCard;
  projectId: string;
  open: boolean;
}>();
const emit = defineEmits<{ toggle: []; tracked: [] }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();

const bodyId = useId();
const number = (value: number, digits = 0) =>
  new Intl.NumberFormat(locale.value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

const progress = computed(() => cardProgress(props.card));
const summary = computed(() => {
  const { queries, problems } = cardSummary(props.card);
  const parts: string[] = [];
  if (queries.key === "single") {
    parts.push(
      t("recommendations.card.summary.single", {
        query: queries.params.query,
        position: number(queries.params.position, 1),
      }),
    );
  } else if (queries.key === "range") {
    parts.push(t("recommendations.card.summary.range", queries.params));
  }
  for (const key of problems) {
    parts.push(t(`recommendations.steps.${key}.problem`));
  }
  return parts.join(" · ");
});

const gain = computed(() =>
  props.card.possibleClicks < 0.5
    ? t("recommendations.card.gainSmall")
    : t("recommendations.card.gain", {
        count: possibleClicksLabel(props.card.possibleClicks, locale.value),
      }),
);

const signals = computed(() => props.card.signals);
const pageTo = computed(() =>
  props.card.pageId
    ? localePath(
        `/project/${props.projectId}/onpage/pages/${encodeURIComponent(props.card.pageId)}`,
      )
    : null,
);

const queryTo = (id: string | null, query: string) =>
  id
    ? localePath(projectKeywordQueryPath(props.projectId, { id, query }))
    : null;

/* Positive is better; the arrow says which way, the colour only repeats it. */
const change = (value: number | null) =>
  value === null || value === 0
    ? null
    : {
        text: `${value > 0 ? "↑" : "↓"} ${number(Math.abs(value), Math.abs(value) < 10 ? 1 : 0)}`,
        class: value > 0 ? "text-green" : "text-red",
      };
const rankChange = (value: number | null) =>
  value === null || value === 0
    ? null
    : {
        text: `${value > 0 ? "↑" : "↓"} ${number(Math.abs(value))}`,
        class: value > 0 ? "text-green" : "text-red",
      };

const titleTone = computed(() => {
  const audit = signals.value.audit;
  return audit.status === "ok" &&
    audit.titleLength !== null &&
    audit.titleLength > 60
    ? "warn"
    : "ok";
});

const metrics = computed(() => {
  const cwv = signals.value.cwv;
  if (cwv.status !== "ok") return [];
  return (["lcp", "cls"] as const).map((key) => {
    const metric = cwv[key];
    return {
      key,
      tone: metric ? CWV_TONE[metric.status] : null,
      status: metric ? t(`recommendations.cwv.status.${metric.status}`) : null,
      value: metric
        ? t(`recommendations.cwv.${key}Value`, {
            value: number(
              metric.value,
              key === "cls" ? 2 : key === "lcp" ? 1 : 0,
            ),
          })
        : "–",
    };
  });
});

const stepView = computed(() =>
  props.card.steps.map((step) => {
    const params = stepParams(step, props.card, locale.value);
    const variant = stepVariant(step.key, params);
    const next = nextCheckKey(step.nextCheck);
    const detail = [
      t(`recommendations.steps.${step.key}.${variant.detail}`, params),
      step.status === "open" && next
        ? t(`recommendations.nextCheck.${next}`, {
            date: step.nextCheck?.date
              ? formatDayMonth(step.nextCheck.date, locale.value)
              : "",
          })
        : null,
      step.status === "done" && step.doneAt
        ? t("recommendations.step.doneAt", {
            date: formatDayMonth(step.doneAt, locale.value),
          })
        : null,
    ].filter((part): part is string => !!part);

    return {
      step,
      title: t(`recommendations.steps.${step.key}.${variant.title}`, params),
      detail: detail.join(" · "),
      tag: t(`recommendations.sources.${step.source}`),
    };
  }),
);

const chipTone = {
  ok: "bg-green-bg text-green",
  warn: "bg-amber-bg text-amber",
  bad: "bg-red-bg text-red",
} as const;
</script>

<template>
  <article class="mt-3 overflow-hidden rounded-xl bg-card shadow-card">
    <h3>
      <button
        type="button"
        class="grid w-full cursor-pointer gap-x-5 gap-y-3 px-5 py-4 text-left hover:bg-card-2 md:grid-cols-[minmax(0,1fr)_150px_170px] md:items-center"
        :aria-expanded="open"
        :aria-controls="bodyId"
        @click="emit('toggle')"
      >
        <span class="flex min-w-0 items-start gap-2.5">
          <Icon
            :name="open ? 'lucide:chevron-down' : 'lucide:chevron-right'"
            class="mt-0.5 size-4 shrink-0 text-fg-3"
            aria-hidden="true"
          />
          <span class="min-w-0">
            <span
              class="block truncate font-mono text-[14.5px] font-normal text-fg"
              :title="card.pageUrl"
            >
              {{ pagePath(card.pageUrl) }}
            </span>
            <span
              class="mt-1 block text-[13.5px] font-normal break-words text-fg-2 md:truncate"
            >
              {{ summary }}
            </span>
          </span>
        </span>
        <span class="block pl-[26px] text-[13px] font-normal text-fg-2 md:pl-0">
          {{
            t("recommendations.card.progress", {
              done: progress.done,
              total: progress.total,
            })
          }}
          <span class="mt-[7px] block">
            <RhMeter :pct="progress.pct" />
          </span>
        </span>
        <span
          class="block pl-[26px] text-[18px] font-medium text-green md:pl-0 md:text-right"
        >
          {{ gain }}
          <small class="mt-0.5 block text-[12.5px] font-normal text-fg-3">
            {{ t(`recommendations.basis.${card.basis}`) }}
          </small>
        </span>
      </button>
    </h3>

    <div v-if="open" :id="bodyId">
      <div
        class="grid border-t border-line md:grid-cols-[1.7fr_1fr_1fr_.8fr] [&>div]:border-line-soft [&>div]:p-5 [&>div+div]:border-t md:[&>div+div]:border-t-0 md:[&>div+div]:border-l"
      >
        <div>
          <h4
            class="mb-2.5 flex justify-between text-[13px] font-medium text-fg-2"
          >
            {{ t("recommendations.columns.gsc.title") }}
            <em class="font-normal text-fg-3 not-italic">{{
              t("recommendations.columns.gsc.note")
            }}</em>
          </h4>
          <p
            v-if="signals.gsc.queries.length === 0"
            class="text-[13.5px] text-fg-2"
          >
            {{ t("recommendations.gsc.none") }}
          </p>
          <div
            v-for="query in signals.gsc.queries"
            :key="query.query"
            class="flex flex-wrap justify-between gap-x-2.5 py-[5px] text-[13.5px]"
          >
            <NuxtLink
              v-if="queryTo(query.keywordQueryId, query.query)"
              :to="queryTo(query.keywordQueryId, query.query)!"
              class="rh-link min-w-0 break-words"
            >
              {{ query.query }}
            </NuxtLink>
            <span v-else class="min-w-0 break-words">{{ query.query }}</span>
            <span class="text-fg-2">
              {{
                t("recommendations.gsc.position", {
                  position: number(query.position, 1),
                })
              }}
              ·
              {{
                t("recommendations.gsc.impressions", {
                  count: number(query.impressions),
                })
              }}
              <template v-if="change(query.change)">
                ·
                <span :class="change(query.change)!.class">{{
                  change(query.change)!.text
                }}</span>
              </template>
            </span>
          </div>
          <p class="pt-[5px] text-[13.5px] text-fg-3">
            {{
              t("recommendations.gsc.total", {
                clicks: number(signals.gsc.clicks),
                ctr: `${number(signals.gsc.ctr, 1)} %`,
              })
            }}
          </p>
        </div>

        <div>
          <h4 class="mb-2.5 text-[13px] font-medium text-fg-2">
            {{ t("recommendations.columns.serp.title") }}
          </h4>
          <p
            v-if="signals.serp.status === 'untracked'"
            class="text-[13.5px] text-fg-2"
          >
            {{
              t("recommendations.serp.untracked", {
                keyword: signals.serp.keyword,
              })
            }}
          </p>
          <template v-else>
            <div class="flex justify-between gap-2.5 py-[5px] text-[13.5px]">
              <span>{{ t("recommendations.serp.rank") }}</span>
              <span class="text-right text-fg-2">
                <template v-if="signals.serp.rank !== null">
                  {{ number(signals.serp.rank) }}
                  <template v-if="rankChange(signals.serp.change7d)">
                    ·
                    <span :class="rankChange(signals.serp.change7d)!.class">{{
                      t("recommendations.serp.change7d", {
                        change: rankChange(signals.serp.change7d)!.text,
                      })
                    }}</span>
                  </template>
                </template>
                <template v-else>{{
                  signals.serp.rankUnknown
                    ? unknownRankText(t, signals.serp.checkedDepth ?? null)
                    : t("recommendations.serp.notFound")
                }}</template>
              </span>
            </div>
            <div
              v-if="signals.serp.aboveCount !== null && signals.serp.rank"
              class="flex justify-between gap-2.5 py-[5px] text-[13.5px]"
            >
              <span>{{
                t("recommendations.serp.above", { to: signals.serp.rank - 1 })
              }}</span>
              <span class="text-right text-fg-2">{{
                t("recommendations.serp.aboveCount", {
                  count: number(signals.serp.aboveCount),
                })
              }}</span>
            </div>
            <div
              v-if="signals.serp.localPack !== null"
              class="flex justify-between gap-2.5 py-[5px] text-[13.5px]"
            >
              <span>{{ t("recommendations.serp.localPack") }}</span>
              <span class="text-right text-fg-2">{{
                t(
                  signals.serp.localPack
                    ? "recommendations.serp.localIn"
                    : "recommendations.serp.localOut",
                )
              }}</span>
            </div>
          </template>
        </div>

        <div>
          <h4
            class="mb-2.5 flex justify-between text-[13px] font-medium text-fg-2"
          >
            {{ t("recommendations.columns.audit.title") }}
            <em
              v-if="signals.audit.status !== 'none'"
              class="font-normal text-fg-3 not-italic"
              >{{ formatDayMonth(signals.audit.runDate, locale) }}</em
            >
          </h4>
          <p
            v-if="signals.audit.status === 'none'"
            class="text-[13.5px] text-fg-2"
          >
            {{ t("recommendations.audit.none") }}
            <AppCapabilityGate capability="project.write">
              <NuxtLink
                :to="localePath(`/project/${projectId}/onpage/audit`)"
                class="rh-link"
              >
                {{ t("recommendations.audit.start") }}
              </NuxtLink>
            </AppCapabilityGate>
          </p>
          <p
            v-else-if="signals.audit.status === 'not_fetched'"
            class="text-[13.5px] text-fg-2"
          >
            {{
              t("recommendations.audit.notFetched", {
                date: formatDayMonth(signals.audit.runDate, locale),
              })
            }}
          </p>
          <template v-else>
            <div class="flex justify-between gap-2.5 py-[5px] text-[13.5px]">
              <span>{{ t("recommendations.audit.title") }}</span>
              <span
                v-if="signals.audit.titleLength !== null"
                class="inline-flex h-6 items-center rounded-full px-2.5 text-[12.5px] whitespace-nowrap"
                :class="chipTone[titleTone]"
              >
                {{
                  t("recommendations.audit.titleChars", {
                    count: number(signals.audit.titleLength),
                  })
                }}
              </span>
              <span v-else class="text-fg-2">–</span>
            </div>
            <div class="flex justify-between gap-2.5 py-[5px] text-[13.5px]">
              <span>{{ t("recommendations.audit.inbound") }}</span>
              <span class="text-right text-fg-2">{{
                t("recommendations.audit.inboundValue", {
                  count: number(signals.audit.inboundLinks),
                  median: number(signals.audit.siteMedianInboundLinks, 1),
                })
              }}</span>
            </div>
            <div class="flex justify-between gap-2.5 py-[5px] text-[13.5px]">
              <span>{{ t("recommendations.audit.words") }}</span>
              <span class="text-right text-fg-2">{{
                signals.audit.wordCount === null
                  ? "–"
                  : number(signals.audit.wordCount)
              }}</span>
            </div>
          </template>
        </div>

        <div>
          <h4
            class="mb-2.5 flex justify-between text-[13px] font-medium text-fg-2"
          >
            {{ t("recommendations.columns.cwv.title") }}
            <em class="font-normal text-fg-3 not-italic">{{
              t("recommendations.columns.cwv.note")
            }}</em>
          </h4>
          <p
            v-if="signals.cwv.status === 'none'"
            class="text-[13.5px] text-fg-2"
          >
            {{ t("recommendations.cwv.none") }}
          </p>
          <div
            v-for="metric in metrics"
            :key="metric.key"
            class="flex justify-between gap-2.5 py-[5px] text-[13.5px]"
          >
            <span>{{ t(`recommendations.cwv.${metric.key}`) }}</span>
            <span
              v-if="metric.tone"
              class="inline-flex h-6 items-center rounded-full px-2.5 text-[12.5px] whitespace-nowrap"
              :class="chipTone[metric.tone as keyof typeof chipTone]"
            >
              {{ metric.value }}
              <span class="sr-only">, {{ metric.status }}</span>
            </span>
            <span v-else class="text-fg-2">–</span>
          </div>
        </div>
      </div>

      <div class="border-t border-line px-5 pt-1.5 pb-2">
        <h4 class="sr-only">{{ t("recommendations.card.stepsHeading") }}</h4>
        <ul>
          <li
            v-for="view in stepView"
            :key="view.step.key"
            class="flex items-start gap-3.5 border-b border-line-soft py-[13px] last:border-b-0"
          >
            <span
              class="mt-px grid size-5 shrink-0 place-items-center rounded-full border-[1.5px]"
              :class="
                view.step.status === 'done'
                  ? 'border-green bg-green-bg text-green'
                  : 'border-dash'
              "
            >
              <Icon
                v-if="view.step.status === 'done'"
                name="lucide:check"
                class="size-3"
                aria-hidden="true"
              />
              <span class="sr-only">{{
                view.step.status === "done"
                  ? t("recommendations.step.statusDone")
                  : t("recommendations.step.statusOpen")
              }}</span>
            </span>
            <div class="min-w-0 flex-1">
              <p
                class="text-[14.5px]"
                :class="
                  view.step.status === 'done'
                    ? 'text-fg-2 line-through decoration-fg-3'
                    : 'text-fg'
                "
              >
                {{ view.title }}
              </p>
              <p class="mt-[3px] text-[13px] break-words text-fg-2">
                {{ view.detail }}
                <template v-if="view.step.suggestions.length > 0">
                  · {{ t("recommendations.step.suggestions") }}
                  <template
                    v-for="(url, index) in view.step.suggestions"
                    :key="url"
                  >
                    <span v-if="index > 0">, </span>
                    <span class="font-mono text-[12.5px]">{{
                      pagePath(url)
                    }}</span>
                  </template>
                </template>
              </p>
              <div
                v-if="
                  view.step.key === 'track-top-query' &&
                  view.step.status === 'open' &&
                  signals.serp.status === 'untracked'
                "
                class="mt-2"
              >
                <AppCapabilityGate
                  capability="project.spend"
                  :label="t('recommendations.step.trackNow')"
                >
                  <AppTrackKeywordDialog
                    :project-id="projectId"
                    :initial-keywords="[signals.serp.keyword]"
                    :trigger-label="t('recommendations.step.trackNow')"
                    trigger-variant="secondary"
                    @tracked="emit('tracked')"
                  />
                </AppCapabilityGate>
              </div>
            </div>
            <span
              class="mt-px inline-flex h-6 shrink-0 items-center rounded-full bg-raised px-2.5 text-[12.5px] whitespace-nowrap text-fg-2"
            >
              {{ view.tag }}
            </span>
          </li>
        </ul>
        <p v-if="pageTo" class="pt-2 pb-2.5 text-[13.5px]">
          <NuxtLink :to="pageTo" class="rh-link">{{
            t("recommendations.card.page")
          }}</NuxtLink>
        </p>
      </div>
    </div>
  </article>
</template>
