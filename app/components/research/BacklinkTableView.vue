<script setup lang="ts">
/*
 * One backlink table: before the first load, the filters, the rows and the
 * footer. Every change of the view goes through the paid action of the table;
 * sorting and paging the loaded rows happen in the browser (RANKH-170).
 */
import { computed, ref, watch } from "vue";

import {
  BACKLINK_STEPS,
  confirmCopy,
  draftFromFilters,
  emptyDraft,
  filtersFromDraft,
  RANK_STEPS,
  spamSteps,
} from "~/utils/backlinks-view";
import type { BacklinkSort, BacklinkView } from "~/utils/backlinks-view";
import type { BacklinkTable } from "~/composables/useBacklinkTable";
import type { BacklinkExport } from "~/composables/useBacklinkExport";
import { formatUnitCount } from "~~/shared/utils/money";
import type {
  BacklinkDomainRow,
  BacklinkExportTable,
  BacklinkLinkRow,
  BacklinkPageRow,
} from "~~/shared/types/backlink-tables";
import {
  countDomainConditions,
  countLinkConditions,
  countPageConditions,
} from "~~/shared/utils/backlink-table-filters";
import { BACKLINK_TABLE_LIMITS } from "~~/shared/utils/backlink-table-limits";

const props = defineProps<{
  table:
    | BacklinkTable<BacklinkLinkRow>
    | BacklinkTable<BacklinkDomainRow>
    | BacklinkTable<BacklinkPageRow>;
  exporter: BacklinkExport;
  /** No paid request is possible: not enabled, no provider, limit reached. */
  blocked: boolean;
  includeSpam: boolean;
  selected?: string | null;
}>();

const emit = defineEmits<{
  domain: [row: BacklinkLinkRow | BacklinkDomainRow];
  links: [url: string];
  showSpam: [];
}>();

const { t, locale } = useI18n();

const name = computed(() => props.table.table);
const shown = computed(() => props.table.shown);
const result = computed(() => props.table.result);
const busy = computed(() => props.table.paid.phase === "running");
/* The table narrowed to one domain, from the panel. */
const onlyDomain = computed(
  () => shown.value?.sourceRootDomain ?? shown.value?.sourceDomain,
);
const perDomain = computed(
  () => shown.value?.mode === "one_per_domain" && !onlyDomain.value,
);

const title = computed(() => t(`research.backlinks.tabs.${name.value}`));

const copy = computed(() => {
  const view = props.table.request?.view ?? props.table.current();
  const { title: key, params, verb } = confirmCopy(props.table.change, view);
  return { title: t(key, params), verb: t(verb) };
});
/* The bar sits under the control that asked; the spam switch shows its own. */
const barPlace = computed(() => {
  const change = props.table.change;
  if (change === "spam") return "head";
  return change === "page" ||
    change === "pageSize" ||
    change === "refresh" ||
    change === "more"
    ? "footer"
    : "filters";
});

// ---------------------------------------------------------------------------
// Filters

const draft = ref(emptyDraft());
watch(
  () => shown.value?.filters,
  (filters) => {
    draft.value = filters ? draftFromFilters(filters) : emptyDraft();
  },
  { immediate: true },
);

const drafted = computed(() => filtersFromDraft(name.value, draft.value));
const changed = computed(
  () =>
    JSON.stringify(drafted.value) !==
    JSON.stringify(
      filtersFromDraft(
        name.value,
        draftFromFilters(shown.value?.filters ?? {}),
      ),
    ),
);
const conditions = computed(() => {
  const context = { includeSpam: props.includeSpam };
  const filters = drafted.value as never;
  if (name.value === "links") {
    return countLinkConditions(filters, {
      ...context,
      sourceDomain: false,
    });
  }
  return name.value === "referring_domains"
    ? countDomainConditions(filters, context)
    : countPageConditions(filters, context);
});
const tooMany = computed(
  () => conditions.value > BACKLINK_TABLE_LIMITS.maxFilterConditions,
);

const apply = () => {
  if (!changed.value || tooMany.value || props.blocked) return;
  void props.table.load({ filters: drafted.value, page: 1 });
};
/* Orders the loaded rows; no request. */
const resort = (sort: BacklinkSort) => props.table.resort(sort);

const mode = computed({
  get: () => shown.value?.mode ?? "one_per_domain",
  set: (value: string) => {
    void props.table.load({ mode: value as BacklinkView["mode"], page: 1 });
  },
});
const modes = computed(() => [
  {
    value: "one_per_domain",
    label: t("research.backlinks.table.perDomain"),
  },
  { value: "all", label: t("research.backlinks.table.allLinks") },
]);

const SORT_LABELS: Record<string, Record<string, string>> = {
  links: {
    firstSeen: "research.backlinks.table.sortFirstSeen",
    sourceDomainRank: "research.backlinks.table.domainRank",
    linkAuthority: "research.backlinks.table.authority",
    spamScore: "research.backlinks.table.spamScore",
  },
  referring_domains: {
    rank: "research.backlinks.figures.rank",
    backlinks: "research.backlinks.figures.backlinks",
    firstSeen: "research.backlinks.table.firstSeen",
    spamScore: "research.backlinks.table.spamScore",
  },
  pages: {
    backlinks: "research.backlinks.figures.backlinks",
    referringDomains: "research.backlinks.figures.referringDomains",
    rank: "research.backlinks.figures.rank",
  },
};
const sortOptions = computed(() =>
  Object.entries(SORT_LABELS[name.value]!).flatMap(([key, label]) => [
    { value: `${key}:desc`, label: `${t(label)} ↓` },
    { value: `${key}:asc`, label: `${t(label)} ↑` },
  ]),
);
const sortValue = computed({
  get: () => {
    const sort = props.table.displaySort;
    return `${sort.key}:${sort.dir}`;
  },
  set: (value: string) => {
    const [key, dir] = value.split(":") as [string, BacklinkSort["dir"]];
    void resort({ key, dir });
  },
});

const stepLabel = (step: string) => {
  const [side, number] = step.split(":") as [string, string];
  return t(`research.backlinks.table.${side === "min" ? "from" : "upTo"}`, {
    value: formatUnitCount(Number(number), locale.value),
  });
};
const steps = (values: string[]) =>
  values.map((value) => ({ value, label: stepLabel(value) }));
const followOptions = computed(() => [
  { value: "follow", label: "Follow" },
  { value: "nofollow", label: "Nofollow" },
]);

// ---------------------------------------------------------------------------
// Export

const exportArgs = () => {
  const target = props.table.shownTarget;
  return target && shown.value ? ([target, shown.value] as const) : null;
};
const exportLoaded = () => {
  const args = exportArgs();
  if (args) {
    void props.exporter.loaded(
      name.value,
      args[0],
      args[1],
      props.table.loadedPages,
    );
  }
};
const exportAll = (table: BacklinkExportTable = name.value) => {
  const args = exportArgs();
  if (args) void props.exporter.all(table, ...args);
};
const quoteAll = () => {
  const args = exportArgs();
  if (args) void props.exporter.quote(name.value, ...args);
};
const exportTitle = computed(() => {
  if (props.exporter.request?.table === "broken_pages") {
    return t("research.backlinks.confirm.fixList");
  }
  const total = result.value?.total;
  return total === null || total === undefined
    ? t("research.backlinks.confirm.allRows")
    : t("research.backlinks.confirm.all", {
        total: formatUnitCount(total, locale.value),
      });
});
/* The loaded rows, each once: what the free export holds. */
const loadedRows = computed(() => props.table.rows.length);

const FIELD =
  "flex h-[34px] w-[210px] items-center gap-2 rounded-md border border-line px-3 focus-within:border-ring max-sm:w-full";
const INPUT =
  "min-w-0 flex-1 border-0 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-fg-3";
const toggle = (on: boolean) =>
  `h-[34px] cursor-pointer rounded-md px-3 text-[13px] ${
    on ? "bg-fg font-medium text-on-fg" : "bg-raised text-fg-2 hover:text-fg"
  }`;
</script>

<template>
  <ResearchBacklinkLoadCard
    v-if="!result"
    :title="title"
    :button="
      table.expired
        ? t('research.backlinks.state.refetch')
        : t('research.backlinks.state.load')
    "
    :action="table.paid"
    :confirm-title="copy.title"
    :disabled="blocked || table.reopening"
    @load="table.load(table.expired?.view ?? {})"
  />

  <RhCard v-else class="min-w-0 !p-0">
    <form class="flex flex-col gap-3 px-4 pt-4 pb-3" @submit.prevent="apply">
      <div class="flex flex-wrap items-center gap-2">
        <RhSegmented
          v-if="name === 'links'"
          v-model="mode"
          :options="modes"
          :label="t('research.backlinks.table.mode')"
        />
        <label :class="FIELD">
          <Icon
            name="lucide:search"
            class="size-4 shrink-0 text-fg-3"
            aria-hidden="true"
          />
          <input
            v-model="draft.include"
            type="text"
            :class="INPUT"
            :placeholder="t(`research.backlinks.table.contains.${name}`)"
            :aria-label="t(`research.backlinks.table.contains.${name}`)"
          />
        </label>
        <label v-if="name !== 'pages'" :class="FIELD">
          <Icon
            name="lucide:search"
            class="size-4 shrink-0 text-fg-3"
            aria-hidden="true"
          />
          <input
            v-model="draft.exclude"
            type="text"
            :class="INPUT"
            :placeholder="t(`research.backlinks.table.excludes.${name}`)"
            :aria-label="t(`research.backlinks.table.excludes.${name}`)"
          />
        </label>
        <div class="ml-auto flex flex-wrap items-center gap-2">
          <AppFilterSelect
            v-model="sortValue"
            :label="t('research.backlinks.table.sorted')"
            :options="sortOptions"
          />
          <ResearchBacklinkExportMenu
            :loaded-rows="loadedRows"
            :total="result.total"
            :all-max-usd="exporter.ceiling"
            :busy="exporter.busy"
            :disabled="!table.rows.length"
            :fix-list="name === 'pages'"
            :own-domain="result.isOwnDomain"
            @open="quoteAll"
            @loaded="exportLoaded"
            @all="exportAll()"
            @fix-list="exportAll('broken_pages')"
          />
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <AppFilterSelect
          v-if="name !== 'pages'"
          v-model="draft.domainRank"
          :label="
            name === 'links'
              ? t('research.backlinks.table.domainRank')
              : t('research.backlinks.figures.rank')
          "
          :options="steps(RANK_STEPS)"
          :all-label="t('research.backlinks.table.all')"
        />
        <AppFilterSelect
          v-if="name === 'links'"
          v-model="draft.authority"
          :label="t('research.backlinks.table.authority')"
          :options="steps(RANK_STEPS)"
          :all-label="t('research.backlinks.table.all')"
        />
        <AppFilterSelect
          v-if="name !== 'links'"
          v-model="draft.backlinks"
          :label="t('research.backlinks.figures.backlinks')"
          :options="steps(BACKLINK_STEPS)"
          :all-label="t('research.backlinks.table.all')"
        />
        <AppFilterSelect
          v-if="name !== 'pages'"
          v-model="draft.spam"
          :label="t('research.backlinks.table.spamScore')"
          :options="steps(spamSteps(includeSpam))"
          :all-label="t('research.backlinks.table.all')"
        />
        <template v-if="name === 'links'">
          <AppFilterSelect
            v-model="draft.follow"
            label="Follow"
            :options="followOptions"
            :all-label="t('research.backlinks.table.both')"
          />
          <button
            type="button"
            :class="toggle(draft.hideLost)"
            :aria-pressed="draft.hideLost"
            @click="draft.hideLost = !draft.hideLost"
          >
            {{ t("research.backlinks.table.hideLost") }}
          </button>
          <button
            type="button"
            :class="toggle(draft.hideBroken)"
            :aria-pressed="draft.hideBroken"
            @click="draft.hideBroken = !draft.hideBroken"
          >
            {{ t("research.backlinks.table.hideBroken") }}
          </button>
        </template>
        <button
          v-if="name === 'pages'"
          type="button"
          :class="toggle(draft.onlyBroken)"
          :aria-pressed="draft.onlyBroken"
          @click="draft.onlyBroken = !draft.onlyBroken"
        >
          {{ t("research.backlinks.table.onlyBroken") }}
        </button>
        <RhButton
          variant="secondary"
          class="ml-auto"
          :disabled="!changed || tooMany || blocked"
          @click="apply"
        >
          {{ t("research.backlinks.table.apply") }}
        </RhButton>
      </div>
      <p v-if="tooMany" role="alert" class="text-[13px] text-red">
        {{
          t("research.backlinks.error.tooManyFilters", {
            limit: BACKLINK_TABLE_LIMITS.maxFilterConditions,
            count: conditions,
            over: conditions - BACKLINK_TABLE_LIMITS.maxFilterConditions,
          })
        }}
      </p>
      <p
        v-if="onlyDomain"
        class="flex items-center gap-2 text-[13px] text-fg-2"
      >
        {{ t("research.backlinks.table.onlyDomain", { domain: onlyDomain }) }}
        <button
          type="button"
          class="rh-link cursor-pointer"
          @click="
            table.load({
              sourceRootDomain: undefined,
              sourceDomain: undefined,
              page: 1,
            })
          "
        >
          {{ t("research.backlinks.table.showAll") }}
        </button>
      </p>
    </form>

    <div class="px-4 empty:hidden">
      <AppPaidActionConfirm
        v-if="barPlace === 'filters'"
        class="mb-3"
        :action="table.paid"
        :title="copy.title"
        :verb="copy.verb"
        :up-to="false"
      />
      <AppPaidActionConfirm
        class="mb-3"
        :action="exporter.paid"
        :title="exportTitle"
        :verb="t('research.backlinks.confirm.load')"
        :up-to="false"
      />
      <p v-if="exporter.notice" role="alert" class="mb-3 text-[13px] text-fg-2">
        <template v-if="exporter.notice.kind === 'incomplete'">
          {{
            t("research.backlinks.export.incomplete", {
              rows: exporter.notice.rows,
              total: exporter.notice.total || "?",
            })
          }}
          {{
            exporter.notice.stop === "spend_limit_reached"
              ? t("research.backlinks.export.stopLimit")
              : exporter.notice.stop
                ? t("research.backlinks.export.stopFailed")
                : ""
          }}
        </template>
        <template v-else>
          {{ t(exporter.notice.key, exporter.notice.params ?? {}) }}
        </template>
      </p>
    </div>

    <div v-if="!table.rows.length" class="px-5 py-10 text-center">
      <h3 class="text-[15px] font-medium text-fg">
        {{ t(`research.backlinks.state.empty.${name}`) }}
      </h3>
      <p class="mx-auto mt-1.5 max-w-[440px] text-sm text-fg-2">
        {{ t("research.backlinks.state.emptyHint") }}
      </p>
      <button
        v-if="!includeSpam"
        type="button"
        class="rh-link mt-3 cursor-pointer text-sm"
        @click="emit('showSpam')"
      >
        {{ t("research.backlinks.state.showSpam") }}
      </button>
    </div>
    <div
      v-else
      class="overflow-x-auto px-1.5"
      role="region"
      :aria-label="title"
      :aria-busy="busy"
      tabindex="0"
    >
      <ResearchBacklinkLinksRows
        v-if="name === 'links'"
        :rows="table.visibleRows as BacklinkLinkRow[]"
        :sort="table.displaySort"
        :per-domain="perDomain"
        :selected="selected"
        @sort="resort"
        @domain="emit('domain', $event)"
      />
      <ResearchBacklinkDomainsRows
        v-else-if="name === 'referring_domains'"
        :rows="table.visibleRows as BacklinkDomainRow[]"
        :sort="table.displaySort"
        :selected="selected"
        @sort="resort"
        @domain="emit('domain', $event)"
      />
      <ResearchBacklinkPagesRows
        v-else
        :rows="table.visibleRows as BacklinkPageRow[]"
        :sort="table.displaySort"
        @sort="resort"
        @links="emit('links', $event)"
      />
    </div>

    <ResearchBacklinkTableFooter
      :page="table.displayPage"
      :page-size="table.displayPageSize"
      :pages="table.displayPages"
      :rows="table.visibleRows.length"
      :total="result.total"
      :loaded="table.rows.length"
      :more-size="table.canLoadMore ? shown!.pageSize : 0"
      :partial="table.partial"
      :unit="
        name === 'links'
          ? perDomain
            ? t('research.backlinks.table.domains')
            : t('research.backlinks.tabs.links')
          : undefined
      "
      :cost-usd="table.loaded?.costUsd ?? result.costUsd"
      :cached="table.loaded?.cached ?? result.cached"
      :stale="table.loaded?.stale ?? result.stale"
      :fetched-at="table.loaded?.fetchedAt ?? result.fetchedAt"
      :disabled="blocked || busy"
      @page="table.setPage($event)"
      @page-size="table.setPageSize($event)"
      @refresh="table.refresh()"
      @more="table.loadMore()"
    />
    <div class="px-4 empty:hidden">
      <AppPaidActionConfirm
        v-if="barPlace === 'footer'"
        class="mb-3"
        :action="table.paid"
        :title="copy.title"
        :verb="copy.verb"
        :up-to="false"
      />
    </div>
  </RhCard>
</template>
