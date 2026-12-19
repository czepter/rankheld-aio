<script setup lang="ts">
import { formatCount, formatDateTime } from "~~/shared/utils/detail-format";
import {
  buildPageStatusTimeline,
  type PageStatusHistoryEvent,
  type PageStatusTimelineEntry,
} from "~/utils/project-page-status";
import { statusCodeKind, statusCodeTone } from "~/utils/page-detail-model";

const props = defineProps<{ events: PageStatusHistoryEvent[] }>();

const { t } = useI18n();

const statusTimeline = computed(() => buildPageStatusTimeline(t, props.events));

/* Two counts in one sentence, so each part chooses its own plural. */
const counted = (key: "changes" | "checks", count: number) =>
  t(`detail.page.history.${key}`, { count: formatCount(count) }, count);

const summary = computed(() => {
  const first = statusTimeline.value[0];
  return first
    ? t("detail.page.history.summary", {
        changes: counted("changes", first.visibleChanges),
        checks: counted("checks", first.totalChecks),
      })
    : undefined;
});

const chip = (entry: PageStatusTimelineEntry) =>
  entry.kind === "technical-error"
    ? {
        tone: "warn" as const,
        text: t("detail.page.history.chip.technical"),
      }
    : {
        tone: statusCodeTone(entry.statusCode),
        text: t(`detail.page.history.chip.${statusCodeKind(entry.statusCode)}`),
      };
</script>

<template>
  <RhRowList :title="$t('detail.page.history.title')" :subtitle="summary">
    <div
      v-for="(entry, index) in statusTimeline"
      :key="`${entry.checkedAt}-${entry.label}-${index}`"
      class="flex items-start gap-3 py-2.5 text-sm"
    >
      <div class="min-w-0 flex-1">
        <p class="text-fg">{{ entry.label }}</p>
        <p class="text-[13px] text-fg-2">
          {{ formatDateTime(entry.checkedAt) }}
        </p>
        <p
          v-if="entry.detail"
          class="mt-1 text-[13px] break-words text-fg-2 [overflow-wrap:anywhere]"
        >
          {{ entry.detail }}
        </p>
        <p v-if="entry.hiddenLabel" class="mt-1 text-[13px] text-fg-3">
          {{ entry.hiddenLabel }}
        </p>
      </div>
      <RhChip :tone="chip(entry).tone">{{ chip(entry).text }}</RhChip>
    </div>
    <p v-if="statusTimeline.length === 0" class="py-3.5 text-sm text-fg-2">
      {{ $t("detail.page.history.empty") }}
    </p>
  </RhRowList>
</template>
