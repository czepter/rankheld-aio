<script setup lang="ts">
import { formatDateTime, formatTimestampDay } from "~/utils/detail-format";
import { coverageLabel, richResultLabel } from "~/utils/google-index";
import type { RhFact } from "~/utils/rh-types";
import type { PageGoogleIndex } from "~~/shared/types/inspection";

const props = defineProps<{ googleIndex: PageGoogleIndex | null }>();

const { t } = useI18n();

const facts = computed<RhFact[]>(() => {
  const index = props.googleIndex;
  if (!index) return [];

  const list: RhFact[] = [];
  const add = (key: string, value: string, extra: Partial<RhFact> = {}) =>
    list.push({
      key,
      label: t(`detail.page.googleIndex.${key}`),
      value,
      ...extra,
    });

  add(
    "status",
    index.indexed === null
      ? t("detail.page.googleIndex.unknown")
      : t(
          index.indexed
            ? "detail.page.googleIndex.indexed"
            : "detail.page.googleIndex.notIndexed",
        ),
  );
  if (index.coverageState) {
    add(index.indexed ? "state" : "reason", coverageLabel(index.coverageState));
  }
  if (index.lastCrawlTime) {
    add("lastCrawl", formatDateTime(index.lastCrawlTime));
  }
  if (index.googleCanonical) {
    add("canonical", index.googleCanonical);
  }
  if (index.richResultIssues.length > 0) {
    add(
      "richResults",
      index.richResultIssues
        .map((issue) => {
          const count = issue.errors + issue.warnings;
          return `${richResultLabel(issue.type)} (${count})`;
        })
        .join(", "),
    );
  }
  return list;
});
</script>

<template>
  <RhRowList
    :title="$t('detail.page.googleIndex.title')"
    :subtitle="
      googleIndex
        ? $t('detail.page.googleIndex.checked', {
            date: formatTimestampDay(googleIndex.checkedAt),
          })
        : undefined
    "
  >
    <p v-if="!googleIndex" class="py-3.5 text-sm text-fg-2">
      {{ $t("detail.page.googleIndex.none") }}
    </p>
    <RhFacts v-else :items="facts" />
  </RhRowList>
</template>
