<script setup lang="ts">
import type {
  KeywordRankingDetail,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import type { ShownBulkCostEstimate } from "~~/shared/utils/serp-cost-estimate";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { Switch } from "~/components/ui/switch";
import { formatDateTime, urlPath } from "~~/shared/utils/detail-format";
import {
  effectiveActive,
  effectiveFrequency,
  frequencyMonthlyUsd,
  groupSource,
  monthlyPriceParts,
  amountsHidden,
  monthlyMeasurements,
  ownRankings,
  pageChoices,
  pageIdForUrl,
  targetPageHint,
  type TrackingDraft,
} from "~/utils/keyword-tracking-draft";
import { unknownRankText } from "~/utils/unknown-rank";

/* The form of the tracking drawer. It edits a draft and saves nothing. */
const props = defineProps<{
  detail: KeywordRankingDetail;
  groups: { id: string; name: string }[];
  pages: { id: string; url: string }[];
  snapshot: SerpSnapshot | null;
  estimate: ShownBulkCostEstimate | null;
  optionsFailed: boolean;
}>();

const draft = defineModel<TrackingDraft>("draft", { required: true });
const emit = defineEmits<{ "retry-options": [] }>();

const { t, locale } = useI18n();

const set = (change: TrackingDraft) => {
  draft.value = { ...draft.value, ...change };
};

/* ---- status ---- */

const active = computed(() => effectiveActive(props.detail, draft.value));

const statusHint = computed(() => {
  if (!active.value) return t("serp.detail.tracking.pausedHint");
  if (props.detail.lastMeasuredAt) {
    return t("serp.detail.tracking.lastMeasured", {
      date: formatDateTime(props.detail.lastMeasuredAt, locale.value),
    });
  }
  return t(
    props.detail.pending
      ? "serp.detail.tracking.neverMeasured"
      : "serp.detail.tracking.notMeasured",
  );
});

/* ---- frequency ---- */

const frequency = computed(() => effectiveFrequency(props.detail, draft.value));

function priceLabel(tier: SerpFetchFrequency) {
  if (amountsHidden(props.estimate)) {
    return t("costEstimate.unitsPerMonth", {
      count: monthlyMeasurements(tier),
    });
  }
  const usd = frequencyMonthlyUsd(props.estimate, tier);
  if (usd === null) return null;
  const { under, amount } = monthlyPriceParts(usd, locale.value);
  return t(
    under
      ? "serp.detail.tracking.frequencyPriceUnder"
      : "serp.detail.tracking.frequencyPrice",
    { amount },
  );
}

/* ---- target page ---- */

const rankings = computed(() =>
  props.snapshot
    ? ownRankings(props.snapshot.items, props.snapshot.ownDomain)
    : null,
);

const savedPageId = computed(() =>
  pageIdForUrl(props.pages, props.detail.targetPageUrl),
);
const pageId = computed(() =>
  draft.value.targetPageId !== undefined
    ? draft.value.targetPageId
    : savedPageId.value,
);
const targetUrl = computed(() => {
  if (draft.value.targetPageId === undefined) return props.detail.targetPageUrl;
  return (
    props.pages.find((page) => page.id === draft.value.targetPageId)?.url ??
    null
  );
});
const targetText = computed(() =>
  targetUrl.value
    ? urlPath(targetUrl.value)
    : t("serp.detail.tracking.targetPageNone"),
);

const pageSections = computed(() => {
  const { ranking, others } = pageChoices(
    props.pages,
    rankings.value ?? [],
    "",
  );
  const toOption = (page: {
    id: string;
    url: string;
    rank: number | null;
  }) => ({
    id: page.id,
    label: urlPath(page.url),
    meta:
      page.rank === null
        ? undefined
        : t("serp.detail.tracking.rank", { rank: page.rank }),
  });
  return [
    ...(ranking.length
      ? [
          {
            label: t("serp.detail.tracking.pickerRanking"),
            options: ranking.map(toOption),
          },
        ]
      : []),
    {
      label: ranking.length
        ? t("serp.detail.tracking.pickerOthers")
        : undefined,
      options: others.map(toOption),
    },
  ];
});

const hint = computed(() => targetPageHint(targetUrl.value, rankings.value));
/* The target page is missing from a list that ended early: nothing says it
   does not rank. */
const targetUnknown = computed(
  () => hint.value.kind === "absent" && props.detail.positionUnknown,
);
const hintText = computed(() => {
  const value = hint.value;
  if (targetUnknown.value) {
    return unknownRankText(t, props.detail.checkedDepth);
  }
  if (value.kind === "never-measured") {
    return t("serp.detail.tracking.hintNeverMeasured");
  }
  if (value.kind === "none") return t("serp.detail.tracking.hintNone");
  if (value.kind === "best") {
    return t("serp.detail.tracking.hintBest", { rank: value.rank });
  }
  if (value.kind === "lower") {
    return t("serp.detail.tracking.hintLower", {
      rank: value.rank,
      url: urlPath(value.betterUrl),
      betterRank: value.betterRank,
    });
  }
  return value.betterUrl === null
    ? t("serp.detail.tracking.hintAbsent")
    : t("serp.detail.tracking.hintAbsentBetter", {
        url: urlPath(value.betterUrl),
        betterRank: value.betterRank,
      });
});
const hintWarns = computed(
  () =>
    !targetUnknown.value &&
    (hint.value.kind === "lower" || hint.value.kind === "absent"),
);

/* ---- group ---- */

const source = computed(() => groupSource(props.detail));
const groupName = computed(
  () =>
    props.groups.find((group) => group.id === props.detail.groupId)?.name ??
    props.detail.groupName ??
    t("serp.detail.tracking.groupNone"),
);

const groupView = computed<"rule" | "handed-back" | "picker">(() => {
  /* A keyword in a rule group stays read-only until the user takes over. */
  if (source.value === "rule" && draft.value.groupId === undefined) {
    return "rule";
  }
  if (source.value === "manual" && draft.value.groupId === null) {
    return "handed-back";
  }
  return "picker";
});
const groupPicked = computed(() => draft.value.groupId ?? props.detail.groupId);
const pickedGroupName = computed(() => {
  const id = groupPicked.value;
  if (id === null) return t("serp.detail.tracking.groupNone");
  return (
    props.groups.find((group) => group.id === id)?.name ??
    props.detail.groupName
  );
});
/* "No group" only exists where no rule or manual pick assigns one. */
const groupNoneLabel = computed(() =>
  source.value === "none" ? t("serp.detail.tracking.groupNone") : undefined,
);
const showManualHint = computed(
  () =>
    groupView.value === "picker" &&
    (source.value === "manual" || draft.value.groupId !== undefined) &&
    !(source.value === "none" && draft.value.groupId === null),
);

/* Pins the current group by hand; from the handed-back state it undoes that. */
function takeOverGroup() {
  set({ groupId: props.detail.groupId });
}

function handBackToRules() {
  if (source.value === "manual") {
    set({ groupId: null });
  } else {
    // A rule group: drop the pick and show the rule again.
    const { groupId: _dropped, ...rest } = draft.value;
    draft.value = rest;
  }
}

const linkClass =
  "cursor-pointer rounded-sm text-fg underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-ring";
const hintClass = "mt-1.5 text-[13px] text-fg-2";
const readonlyClass =
  "flex min-h-9 w-full items-center gap-2 rounded-md border border-dashed border-line px-3 text-sm text-fg";
</script>

<template>
  <div class="grid gap-7">
    <div class="flex items-start gap-3">
      <Switch
        id="tracking-active"
        class="mt-0.5"
        aria-labelledby="tracking-status"
        aria-describedby="tracking-status-hint"
        :model-value="active"
        @update:model-value="set({ active: $event })"
      />
      <div>
        <div id="tracking-status" class="text-sm font-medium text-fg">
          {{
            active
              ? $t("serp.detail.tracking.statusActive")
              : $t("serp.detail.tracking.statusPaused")
          }}
        </div>
        <p id="tracking-status-hint" class="mt-0.5 text-[13px] text-fg-2">
          {{ statusHint }}
        </p>
      </div>
    </div>

    <section
      class="transition-opacity"
      :class="active ? '' : 'opacity-40'"
      :inert="active ? undefined : true"
    >
      <h3 id="tracking-frequency" class="text-sm font-medium text-fg">
        {{ $t("serp.detail.tracking.frequencyTitle") }}
      </h3>
      <div
        class="mt-2 grid grid-cols-3 gap-2"
        role="radiogroup"
        aria-labelledby="tracking-frequency"
      >
        <label
          v-for="tier in [...SERP_FETCH_FREQUENCIES].reverse()"
          :key="tier"
          class="relative flex cursor-pointer flex-col gap-0.5 rounded-md border border-line bg-card px-3 py-2.5 text-sm has-checked:border-fg has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-ring"
        >
          <input
            type="radio"
            name="tracking-frequency"
            class="sr-only"
            :value="tier"
            :checked="frequency === tier"
            @change="set({ fetchFrequency: tier })"
          />
          <span class="font-medium text-fg">
            {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </span>
          <span v-if="priceLabel(tier)" class="text-xs text-fg-2">
            {{ priceLabel(tier) }}
          </span>
        </label>
      </div>
    </section>

    <section>
      <h3 class="text-sm font-medium text-fg">
        {{ $t("serp.detail.tracking.assignmentTitle") }}
      </h3>

      <div class="mt-3 grid gap-5">
        <div>
          <label
            for="tracking-target-page"
            class="mb-1.5 block text-[13px] text-fg-2"
          >
            {{ $t("serp.detail.tracking.targetPage") }}
          </label>
          <div v-if="optionsFailed" :class="readonlyClass">
            <span class="truncate font-mono text-[13px]">{{ targetText }}</span>
          </div>
          <template v-else>
            <AppKeywordTrackingPicker
              id="tracking-target-page"
              mono
              describedby="tracking-target-hint"
              :text="targetText"
              :selected-id="pageId"
              :sections="pageSections"
              :none-label="$t('serp.detail.tracking.targetPageNone')"
              :search-placeholder="$t('serp.detail.tracking.pickerSearch')"
              :no-hits-label="$t('serp.detail.tracking.pickerNoHits')"
              @pick="set({ targetPageId: $event })"
            />
            <p
              id="tracking-target-hint"
              class="flex gap-1.5 text-[13px]"
              :class="[hintWarns ? 'text-amber' : 'text-fg-2', 'mt-1.5']"
            >
              <Icon
                v-if="hintWarns"
                name="lucide:triangle-alert"
                class="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{{ hintText }}</span>
            </p>
          </template>
        </div>

        <div>
          <label
            for="tracking-group"
            class="mb-1.5 block text-[13px] text-fg-2"
          >
            {{ $t("serp.detail.tracking.group") }}
          </label>

          <div v-if="optionsFailed" id="tracking-group" :class="readonlyClass">
            <span class="truncate">{{ groupName }}</span>
            <span
              v-if="source === 'rule'"
              class="ml-auto shrink-0 rounded-full bg-raised px-2 py-0.5 text-xs text-fg-2"
            >
              {{ $t("serp.detail.tracking.groupByRule") }}
            </span>
          </div>

          <template v-else-if="groupView === 'rule'">
            <div id="tracking-group" :class="readonlyClass">
              <span class="truncate">{{ groupName }}</span>
              <span
                class="ml-auto shrink-0 rounded-full bg-raised px-2 py-0.5 text-xs text-fg-2"
              >
                {{ $t("serp.detail.tracking.groupByRule") }}
              </span>
            </div>
            <p :class="hintClass">
              {{ $t("serp.detail.tracking.groupRuleHint") }}
              <button type="button" :class="linkClass" @click="takeOverGroup">
                {{ $t("serp.detail.tracking.groupPick") }}
              </button>
            </p>
          </template>

          <template v-else-if="groupView === 'handed-back'">
            <div id="tracking-group" :class="readonlyClass">
              <span class="truncate">
                {{ $t("serp.detail.tracking.groupHandedBack") }}
              </span>
            </div>
            <p :class="hintClass">
              <button type="button" :class="linkClass" @click="takeOverGroup">
                {{ $t("serp.detail.tracking.groupPick") }}
              </button>
            </p>
          </template>

          <template v-else>
            <AppKeywordTrackingPicker
              id="tracking-group"
              :text="pickedGroupName ?? ''"
              :selected-id="groupPicked"
              :sections="[
                {
                  options: groups.map((group) => ({
                    id: group.id,
                    label: group.name,
                  })),
                },
              ]"
              :none-label="groupNoneLabel"
              :search-placeholder="$t('serp.detail.tracking.pickerSearch')"
              :no-hits-label="$t('serp.detail.tracking.pickerNoHits')"
              @pick="set({ groupId: $event })"
            />
            <p v-if="showManualHint" :class="hintClass">
              {{ $t("serp.detail.tracking.groupManualHint") }}
              <button type="button" :class="linkClass" @click="handBackToRules">
                {{ $t("serp.detail.tracking.groupHandBack") }}
              </button>
            </p>
          </template>
        </div>

        <p
          v-if="optionsFailed"
          class="flex gap-1.5 text-[13px] text-amber"
          role="status"
        >
          <Icon
            name="lucide:triangle-alert"
            class="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span>
            {{ $t("serp.detail.tracking.optionsFailed") }}
            <button
              type="button"
              :class="linkClass"
              @click="emit('retry-options')"
            >
              {{ $t("serp.detail.tracking.optionsRetry") }}
            </button>
          </span>
        </p>
      </div>
    </section>
  </div>
</template>
