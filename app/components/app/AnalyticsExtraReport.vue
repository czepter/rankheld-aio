<script setup lang="ts">
import {
  analyticsErrorText,
  apiError,
  formatCount,
  formatDate,
  formatMoney,
  formatRate,
} from "~/utils/analytics-ui";

/** One of the live reports of Google Analytics as a table. */
const props = defineProps<{
  report: string;
  rows: Array<Record<string, unknown>>;
  currency?: string | null;
  error?: unknown;
  /** Off: no text asks to reconnect. */
  canConnect?: boolean;
}>();

const { t, locale } = useI18n();

type Column = { label: string; end?: boolean; mono?: boolean };
type Table = { columns: Column[]; rows: string[][] };

const count = (value: unknown) => formatCount(value as number, locale.value);

const table = computed<Table | null>(() => {
  const rows = props.rows;
  const column = (key: string, options: Omit<Column, "label"> = {}) => ({
    label: t(key),
    ...options,
  });
  const end = { end: true };
  const path = { mono: true };

  switch (props.report) {
    case "key_events":
      return {
        columns: [
          column("analyticsUi.extra.event"),
          column("analyticsUi.metrics.keyEvents", end),
          column("analyticsUi.extra.topPages", path),
        ],
        rows: rows.map((row) => [
          String(row.eventName),
          count(row.keyEvents),
          (row.topLandingPages as Array<{ landingPage: string }>)
            .slice(0, 3)
            .map((page) => page.landingPage)
            .join(", "),
        ]),
      };
    case "acquisition":
      return {
        columns: [
          column("analyticsUi.extra.group"),
          column("analyticsUi.extra.value"),
          column("analyticsUi.metrics.sessions", end),
          column("analyticsUi.metrics.keyEvents", end),
        ],
        rows: rows.map((row) => [
          t(
            row.breakdown === "channel_group"
              ? "analyticsUi.extra.channel"
              : "analyticsUi.extra.sourceMedium",
          ),
          String(row.value),
          count(row.sessions),
          count(row.keyEvents),
        ]),
      };
    case "ecommerce":
      return {
        columns: [
          column("analyticsUi.unmatched.page", path),
          column("analyticsUi.extra.purchases", end),
          column("analyticsUi.metrics.revenue", end),
          column("analyticsUi.extra.items", end),
        ],
        rows: rows.map((row) => [
          String(row.landingPage),
          count(row.purchases),
          formatMoney(row.revenue as number, props.currency, locale.value),
          count(row.items),
        ]),
      };
    case "site_search":
      return {
        columns: [
          column("analyticsUi.extra.term"),
          column("analyticsUi.extra.views", end),
        ],
        rows: rows.map((row) => [String(row.searchTerm), count(row.count)]),
      };
    case "audience":
      return {
        columns: [
          column("analyticsUi.extra.group"),
          column("analyticsUi.extra.value"),
          column("analyticsUi.metrics.sessions", end),
          column("analyticsUi.metrics.activeUsers", end),
        ],
        rows: rows.map((row) => [
          t(`analyticsUi.extra.${String(row.breakdown)}`),
          String(row.value),
          count(row.sessions),
          count(row.activeUsers),
        ]),
      };
    default:
      return null;
  }
});

const health = computed(() => {
  const row = props.rows[0];
  if (props.report !== "measurement_health" || !row) return null;
  const yesNo = (value: unknown) =>
    t(value ? "analyticsUi.extra.yes" : "analyticsUi.extra.no");
  const fact = (key: string, value: string) => ({
    key,
    label: t(`analyticsUi.extra.${key}`),
    value,
  });
  const names = row.keyEventNames as string[];
  return [
    fact("receivesData", yesNo(row.receivesData)),
    fact(
      "lastDay",
      row.lastDayWithSessions
        ? formatDate(String(row.lastDayWithSessions), locale.value)
        : "—",
    ),
    fact(
      "configured",
      row.keyEventsConfigured ? names.join(", ") : yesNo(false),
    ),
    fact(
      "notSet",
      `${formatRate(row.notSetLandingShare as number, locale.value)} %`,
    ),
  ];
});

const errorText = computed(() => {
  if (!props.error) return null;
  const { code } = apiError(props.error);
  if (code === "analytics_report_not_supported") {
    return t("analyticsUi.report.notSupported");
  }
  if (code === "analytics_reauth_required") {
    return t(
      props.canConnect
        ? "analyticsUi.report.reauth"
        : "analyticsUi.report.expired",
    );
  }
  return analyticsErrorText(t, locale.value, props.error);
});
</script>

<template>
  <p v-if="errorText" class="px-3.5 py-3 text-sm text-fg-2" role="alert">
    {{ errorText }}
  </p>
  <p v-else-if="rows.length === 0" class="px-3.5 py-3 text-sm text-fg-2">
    {{ t("analyticsUi.common.noData") }}
  </p>
  <div v-else-if="health" class="px-3.5 pb-2">
    <RhFacts :items="health" />
  </div>
  <div v-else-if="table" class="overflow-x-auto">
    <table class="rh-table w-full">
      <thead>
        <tr>
          <th
            v-for="item in table.columns"
            :key="item.label"
            :class="item.end ? 'text-right' : ''"
          >
            {{ item.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, index) in table.rows" :key="index">
          <td
            v-for="(value, at) in row"
            :key="at"
            :class="[
              table.columns[at]!.end ? 'text-right tabular-nums' : '',
              table.columns[at]!.mono
                ? 'font-mono text-[13px] [overflow-wrap:anywhere]'
                : '',
            ]"
          >
            {{ value }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
