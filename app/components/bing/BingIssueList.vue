<script setup lang="ts">
import type { BingCrawlIssueRow } from "~~/shared/types/bing";
import { bingIssueLabel, formatBingCount } from "~/utils/bing-section";
import { bingPagePath } from "~/utils/bing-crawl-view";
import type { SectionState } from "~/utils/section-state";

/*
 * The crawl issues of the newest snapshot: page, answer code, what Bing found
 * and how many links point at the page.
 */
const props = defineProps<{
  issues: BingCrawlIssueRow[];
  state: SectionState;
  /** Rows Bing has in the snapshot, when more than are loaded. */
  total?: number | null;
}>();

const { t, locale } = useI18n();
const listLabels = useRhListLabels();

const columns = computed(() => [
  { key: "page", label: t("bing.crawl.page") },
  { key: "code", label: t("bing.crawl.code") },
  { key: "problem", label: t("bing.crawl.problem") },
  { key: "inLinks", label: t("bing.crawl.inLinks"), align: "right" as const },
]);

const rows = computed(() =>
  props.issues.map((issue) => ({
    page: bingPagePath(issue.url),
    url: issue.url,
    code: issue.httpCode === null ? "—" : String(issue.httpCode),
    problem:
      issue.issues.length === 0
        ? "—"
        : issue.issues.map((flag) => bingIssueLabel(flag, t)).join(", "),
    inLinks: issue.inLinks,
  })),
);

const totalText = computed(() =>
  props.total && props.total > props.issues.length
    ? formatBingCount(props.total, locale.value)
    : null,
);
</script>

<template>
  <RhListTable
    :columns="columns"
    :rows="rows"
    :state="state"
    :total-text="totalText"
    :empty-text="$t('bing.crawl.noIssues')"
    :labels="listLabels"
    data-bing-issues
  >
    <template #cell-page="{ row }">
      <span class="rh-clip rh-clip-min font-mono" :title="String(row.url)">
        {{ row.page }}
      </span>
    </template>
    <template #cell-inLinks="{ row }">
      {{ formatBingCount(row.inLinks as number | null, locale) }}
    </template>
  </RhListTable>
</template>
