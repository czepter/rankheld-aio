<script setup lang="ts">
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import type {
  AiOverviewAnswerPart,
  AiOverviewSource,
  AiOverviewSummary,
} from "~/utils/serp-snapshot-insights";

/* The AI overview as the head of the list: what it says and which page each
   part rests on, then every source with its organic position and how often it
   was cited. */
const props = defineProps<{
  summary: AiOverviewSummary;
  /** Day counts of the selected range; null when the detail has none. */
  days: KeywordRankingDetail["aiOverview"] | null;
}>();

const SHOWN_PARTS = 3;

const { t } = useI18n();
const count = computed(() => props.summary.sources.length);
const hasDays = computed(() => (props.days?.measuredDays ?? 0) > 0);

const allParts = ref(false);
const visibleParts = computed(() =>
  allParts.value
    ? props.summary.parts
    : props.summary.parts.slice(0, SHOWN_PARTS),
);

/* Which source's passage each part shows: the picked one, else a competitor,
   else the first. */
const picked = ref<Record<number, string>>({});
function shownSource(part: AiOverviewAnswerPart, index: number) {
  return (
    part.sources.find((entry) => entry.source.domain === picked.value[index]) ??
    part.sources.find(
      (entry) => entry.source.competitor && !entry.source.own,
    ) ??
    part.sources[0] ??
    null
  );
}

const expanded = ref<Record<string, boolean>>({});

const label = (source: AiOverviewSource) =>
  source.googleEntry
    ? t("serp.detail.snapshot.aiOverview.googleEntry")
    : source.domain;

function chipLabel(source: AiOverviewSource) {
  return source.competitor && !source.own
    ? t("serp.detail.snapshot.aiOverview.competitorSource", {
        domain: label(source),
      })
    : label(source);
}

function chipTone(source: AiOverviewSource) {
  if (source.own) return "blue";
  return source.competitor ? "warn" : "neutral";
}

const position = (rank: number | null) =>
  rank === null ? "–" : t("serp.detail.snapshot.aiOverview.position", { rank });

const citedOn = (on: number) =>
  t("serp.detail.snapshot.aiOverview.sourceDays", {
    on,
    total: props.days?.measuredDays ?? 0,
  });

const path = (url: string) => {
  try {
    const parsed = new URL(url);
    return parsed.pathname + parsed.search;
  } catch {
    return url;
  }
};

type Row = AiOverviewSource & { days: number | null };

/* The own domain is always in the table when it ranks: as a source when
   cited, otherwise as the comparison row at the end. */
const rows = computed<Row[]>(() => {
  const list: Row[] = props.summary.sources.map((source) => ({
    ...source,
    days: props.days?.sourceDays[source.domain] ?? null,
  }));
  const own = props.summary.ownResult;
  if (own && !props.summary.citesOwn && list.length > 0) {
    list.push({
      domain: own.domain,
      own: true,
      competitor: false,
      googleEntry: false,
      pages: [own.page],
      position: own.page.position,
      days: props.days?.ownDays ?? null,
    });
  }
  return list;
});
</script>

<template>
  <div
    class="@container mb-2.5 min-w-0 rounded-md border border-dashed border-dash px-3 py-2 text-[13.5px] text-fg-2"
    data-ai-overview
  >
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span class="min-w-0 flex-1">
        <b class="font-medium text-fg">{{
          t("serp.detail.snapshot.aiOverview.title")
        }}</b>
        <template v-if="count > 0">
          ·
          {{ t("serp.detail.snapshot.aiOverview.cites", { count }, count) }}
          ·
          <span
            :class="
              summary.citesOwn ? 'font-medium text-blue-ink' : 'text-amber'
            "
            >{{
              t(
                summary.citesOwn
                  ? "serp.detail.snapshot.aiOverview.ownYes"
                  : "serp.detail.snapshot.aiOverview.ownNot",
              )
            }}</span
          >
        </template>
      </span>
      <span v-if="days && days.measuredDays > 0" class="text-fg-3">{{
        t("serp.detail.snapshot.aiOverview.days", {
          on: days.onPageDays,
          total: days.measuredDays,
        })
      }}</span>
    </div>

    <p v-if="count > 0 && summary.parts.length === 0" class="mt-1 text-fg-3">
      {{ t("serp.detail.snapshot.aiOverview.textMissing") }}
    </p>

    <div
      v-for="(part, index) in visibleParts"
      :key="index"
      class="mt-3 grid gap-3 border-t border-dash pt-3 @2xl:grid-cols-2 @2xl:gap-6"
    >
      <div class="min-w-0">
        <h4 v-if="part.title" class="mb-1 font-medium text-fg">
          {{ part.title }}
        </h4>
        <p class="leading-relaxed break-words whitespace-pre-line text-fg">
          {{ part.text }}
        </p>
        <ul v-if="part.sources.length > 0" class="mt-2 flex flex-wrap gap-1.5">
          <li
            v-for="entry in part.sources"
            :key="entry.source.domain"
            class="max-w-full"
          >
            <button
              type="button"
              class="max-w-full cursor-pointer rounded-full border border-transparent aria-pressed:border-fg-3"
              :aria-pressed="
                shownSource(part, index)?.source.domain === entry.source.domain
              "
              @click="picked[index] = entry.source.domain"
            >
              <RhChip :tone="chipTone(entry.source)" class="max-w-full">
                <span class="truncate">{{ chipLabel(entry.source) }}</span>
              </RhChip>
            </button>
          </li>
        </ul>
      </div>

      <figure
        v-if="shownSource(part, index)"
        class="min-w-0 self-start rounded-md bg-raised/50 px-3 py-2.5"
      >
        <figcaption>
          <a
            v-if="shownSource(part, index)!.page.url"
            :href="shownSource(part, index)!.page.url!"
            target="_blank"
            rel="noopener noreferrer"
            class="rh-link block truncate"
            >{{
              shownSource(part, index)!.page.title ??
              label(shownSource(part, index)!.source)
            }}</a
          >
          <span v-else class="block truncate text-fg">{{
            shownSource(part, index)!.page.title
          }}</span>
          <span class="block truncate text-[12.5px] text-fg-3">
            {{ label(shownSource(part, index)!.source) }}
            <template v-if="shownSource(part, index)!.page.position !== null">
              ·
              {{
                t("serp.detail.snapshot.aiOverview.positionLine", {
                  rank: shownSource(part, index)!.page.position,
                })
              }}
            </template>
          </span>
        </figcaption>
        <blockquote
          v-if="shownSource(part, index)!.page.passage"
          class="mt-1.5 leading-relaxed break-words"
        >
          {{ shownSource(part, index)!.page.passage }}
        </blockquote>
        <p v-else class="mt-1.5 text-fg-3">
          {{ t("serp.detail.snapshot.aiOverview.passageMissing") }}
        </p>
      </figure>
    </div>

    <button
      v-if="summary.parts.length > SHOWN_PARTS"
      type="button"
      class="rh-link mt-2 cursor-pointer"
      :aria-expanded="allParts"
      @click="allParts = !allParts"
    >
      {{
        allParts
          ? t("serp.detail.snapshot.aiOverview.lessSections")
          : t("serp.detail.snapshot.aiOverview.allSections", {
              count: summary.parts.length,
            })
      }}
    </button>

    <div v-if="rows.length > 0" class="mt-3 overflow-x-auto">
      <table class="w-full min-w-[34rem] table-fixed border-collapse text-left">
        <colgroup>
          <col class="w-[26%]" />
          <col />
          <col class="w-24" />
          <col v-if="hasDays" class="w-32" />
        </colgroup>
        <thead class="text-[12.5px] text-fg-3">
          <tr class="border-b border-dash">
            <th class="py-1.5 pr-3 font-medium">
              {{ t("serp.detail.snapshot.aiOverview.colSource") }}
            </th>
            <th class="py-1.5 pr-3 font-medium">
              {{ t("serp.detail.snapshot.aiOverview.colPage") }}
            </th>
            <th class="py-1.5 text-right font-medium">
              {{ t("serp.detail.snapshot.aiOverview.colPosition") }}
            </th>
            <th v-if="hasDays" class="py-1.5 text-right font-medium">
              {{ t("serp.detail.snapshot.aiOverview.colDays") }}
            </th>
          </tr>
        </thead>
        <tbody class="align-top">
          <tr
            v-for="row in rows"
            :key="row.domain"
            class="border-b border-dash/60 last:border-0"
            :class="row.own ? 'bg-blue/10' : ''"
          >
            <td class="py-2 pr-3">
              <span class="block truncate font-medium text-fg">{{
                label(row)
              }}</span>
              <RhChip v-if="row.own" tone="blue">{{
                t("serp.detail.snapshot.aiOverview.you")
              }}</RhChip>
              <RhChip v-else-if="row.competitor" tone="warn">{{
                t("serp.detail.snapshot.aiOverview.competitor")
              }}</RhChip>
            </td>
            <td class="py-2 pr-3">
              <template
                v-for="(page, pageIndex) in expanded[row.domain]
                  ? row.pages
                  : row.pages.slice(0, 1)"
                :key="pageIndex"
              >
                <a
                  v-if="page.url"
                  :href="page.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="rh-link block truncate"
                  >{{ page.title ?? path(page.url) }}</a
                >
                <span v-else class="block truncate text-fg">{{
                  page.title
                }}</span>
                <span
                  v-if="page.url && !row.googleEntry"
                  class="block truncate font-mono text-[12px] text-fg-3"
                  >{{ path(page.url)
                  }}<template v-if="pageIndex > 0 && page.position !== null">
                    · {{ position(page.position) }}</template
                  ></span
                >
              </template>
              <button
                v-if="row.pages.length > 1"
                type="button"
                class="rh-link cursor-pointer text-[12.5px]"
                :aria-expanded="Boolean(expanded[row.domain])"
                @click="expanded[row.domain] = !expanded[row.domain]"
              >
                {{
                  expanded[row.domain]
                    ? t("serp.detail.snapshot.aiOverview.lessPages")
                    : t(
                        "serp.detail.snapshot.aiOverview.morePages",
                        { count: row.pages.length - 1 },
                        row.pages.length - 1,
                      )
                }}
              </button>
            </td>
            <td class="py-2 text-right whitespace-nowrap">
              {{ position(row.position) }}
            </td>
            <td
              v-if="hasDays"
              class="py-2 text-right whitespace-nowrap"
              :class="row.own && row.days === 0 ? 'text-amber' : ''"
            >
              {{ row.days === null ? "–" : citedOn(row.days) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
