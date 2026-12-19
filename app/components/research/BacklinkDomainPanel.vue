<script setup lang="ts">
/*
 * All links of one linking domain, over the page. They are their own paid
 * request, priced when the panel opens.
 */
import { computed } from "vue";

import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { ageOf, dayLabel, pathOf } from "~/utils/backlinks-view";
import { formatUnitCount, formatUsd } from "~~/shared/utils/money";
import type { BacklinkTable } from "~/composables/useBacklinkTable";
import { truncateForDisplay } from "~~/shared/utils/foreign-content";
import type { BacklinkLinkRow } from "~~/shared/types/backlink-tables";

export type PanelDomain = {
  name: string;
  key: string;
  /** A referring domain counts its hosts; a link row names one host. */
  root: boolean;
  rank: number | null;
  spamScore: number | null;
  links: number | null;
  pages: number | null;
};

const props = defineProps<{
  domain: PanelDomain | null;
  table: BacklinkTable<BacklinkLinkRow>;
  blocked: boolean;
}>();

const emit = defineEmits<{ close: []; filter: [] }>();

const { t, locale } = useI18n();

const count = (value: number) => formatUnitCount(value, locale.value)!;
const linkCount = (value: number) =>
  t("research.backlinks.panel.links", { links: count(value) }, value);

const chips = computed(() => {
  const domain = props.domain;
  if (!domain) return [];
  const list: { label: string; value: string }[] = [];
  if (domain.rank !== null) {
    list.push({
      label: t("research.backlinks.table.domainRank"),
      value: count(domain.rank),
    });
  }
  if (domain.spamScore !== null) {
    list.push({
      label: t("research.backlinks.table.spamScore"),
      value: count(domain.spamScore),
    });
  }
  if (domain.links !== null) {
    const links = linkCount(domain.links);
    list.push({
      label: "",
      value:
        domain.pages === null
          ? links
          : t("research.backlinks.panel.linksOnPages", {
              links,
              pages: t(
                "research.backlinks.panel.pageCount",
                { count: count(domain.pages) },
                domain.pages,
              ),
            }),
    });
  }
  return list;
});

const result = computed(() => props.table.result);
const loadTitle = computed(() =>
  props.domain?.links
    ? t(
        "research.backlinks.panel.load",
        { count: count(props.domain.links) },
        props.domain.links,
      )
    : t("research.backlinks.panel.loadUnknown"),
);

const loadedNote = computed(() => {
  const answer = result.value;
  if (!answer) return "";
  const age = ageOf(answer.fetchedAt, new Date(), locale.value);
  if (age.key === "date") {
    return t("research.backlinks.date.loadedOn", { date: age.date });
  }
  if (answer.cached) return t("research.backlinks.table.cached");
  const when =
    age.key === "now"
      ? t("research.backlinks.date.loadedNow")
      : t(
          `research.backlinks.date.loaded${age.key === "minutes" ? "Minutes" : "Hours"}`,
          { count: age.count },
        );
  const price = formatUsd(answer.costUsd, locale.value);
  return price ? `${price} · ${when}` : when;
});

const pages = computed(() => {
  const answer = result.value;
  if (!answer?.total) return 1;
  return Math.min(Math.ceil(answer.total / answer.pageSize), answer.maxPage);
});

const quoted = (anchor: string | null) =>
  anchor === null
    ? t("research.backlinks.panel.noAnchor")
    : t("research.backlinks.panel.quoted", {
        text: truncateForDisplay(anchor).text,
      });

const open = computed({
  get: () => props.domain !== null,
  set: (value: boolean) => {
    if (!value) emit("close");
  },
});
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      class="w-full max-w-full gap-0 border-line bg-overlay p-0 text-fg sm:max-w-[600px]"
      :aria-describedby="undefined"
    >
      <template v-if="domain">
        <div class="px-5 pt-6 pb-4 sm:px-7">
          <SheetTitle
            class="pr-9 font-serif text-[21px] font-normal break-all text-fg sm:text-[24px]"
          >
            {{ domain.name }}
          </SheetTitle>
          <ul class="mt-2.5 flex flex-wrap gap-1.5">
            <li
              v-for="chip in chips"
              :key="chip.label + chip.value"
              class="rounded-full bg-raised px-2.5 py-0.5 text-xs text-fg-2"
            >
              {{ chip.label }}
              <b class="font-medium text-fg">{{ chip.value }}</b>
            </li>
          </ul>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 sm:px-7">
          <AppPaidActionConfirm
            class="mb-3"
            :action="table.paid"
            :title="loadTitle"
            :verb="t('research.backlinks.confirm.load')"
            :up-to="false"
          />
          <RhButton
            v-if="!result && table.paid.phase === 'closed'"
            variant="secondary"
            :disabled="blocked"
            @click="table.load(table.request?.view ?? {})"
          >
            {{ t("research.backlinks.state.load") }}
          </RhButton>
          <p v-if="result && !result.rows.length" class="text-sm text-fg-2">
            {{ t("research.backlinks.state.emptyHint") }}
          </p>
          <ul v-else-if="result">
            <li
              v-for="(row, index) in result.rows"
              :key="index"
              class="border-t border-line-soft py-3.5"
            >
              <p class="text-sm break-words text-fg">
                {{ quoted(row.anchor) }}
              </p>
              <ResearchExternalUrl
                v-if="row.sourceUrl"
                class="mt-0.5"
                :url="row.sourceUrl"
                :cut="row.sourceUrlCut"
              />
              <p
                v-if="row.targetUrl"
                class="mt-0.5 truncate font-mono text-[13px] text-fg-2"
              >
                → {{ pathOf(row.targetUrl) }}
              </p>
              <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <ResearchBacklinkFlags :row="row" />
                <span class="text-[13px] text-fg-2">
                  <template v-if="row.linkAuthority !== null">
                    {{ t("research.backlinks.table.authority") }}
                    {{ row.linkAuthority }}
                  </template>
                  <template
                    v-if="row.linkAuthority !== null && row.spamScore !== null"
                  >
                    ·
                  </template>
                  <template v-if="row.spamScore !== null">
                    {{ t("research.backlinks.table.spam") }} {{ row.spamScore }}
                  </template>
                </span>
                <span
                  v-if="row.firstSeen"
                  class="ml-auto text-[13px] text-fg-3"
                >
                  {{
                    t("research.backlinks.panel.firstSeen", {
                      date: dayLabel(row.firstSeen, locale),
                    })
                  }}
                </span>
              </div>
            </li>
          </ul>
        </div>

        <RhPager
          v-if="result && pages > 1"
          :page="result.page"
          :pages="pages"
          :range-text="linkCount(result.total!)"
          :label="t('research.backlinks.table.pager')"
          :previous-label="t('common.previous')"
          :next-label="t('common.next')"
          @update:page="table.load({ page: $event })"
        />
        <div
          v-if="result"
          class="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4 sm:px-7"
        >
          <p class="text-[13px] text-fg-3">{{ loadedNote }}</p>
          <RhButton variant="secondary" class="ml-auto" @click="emit('filter')">
            {{ t("research.backlinks.panel.filterTable") }}
          </RhButton>
        </div>
      </template>
    </SheetContent>
  </Sheet>
</template>
