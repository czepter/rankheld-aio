<script setup lang="ts">
/* The eight figures of a target. A missing one is a placeholder, never 0. */
import { computed } from "vue";

import { formatUnitCount } from "~~/shared/utils/money";
import type { BacklinkSummaryResult } from "~~/shared/types/backlinks";
import { BACKLINK_FIGURE_KEYS } from "~~/shared/utils/backlink-figures";

const props = defineProps<{ summary: BacklinkSummaryResult }>();

const { t, locale } = useI18n();

const cells = computed(() =>
  BACKLINK_FIGURE_KEYS.map((key) => ({
    key,
    label: t(`research.backlinks.figures.${key}`),
    value: formatUnitCount(props.summary.figures[key], locale.value),
  })),
);

/* One sentence for the figures a single address does not have. */
const DOMAIN_FIGURES = ["brokenPages", "targetSpamScore"];
const scopeNote = computed(() =>
  props.summary.target.scope === "url" &&
  props.summary.unavailable.some((entry) => DOMAIN_FIGURES.includes(entry.key))
    ? t("research.backlinks.figures.domainOnly")
    : null,
);
</script>

<template>
  <RhCard>
    <p class="text-[13px] text-fg-3">
      {{
        t(
          summary.spamFiltered
            ? "research.backlinks.figures.filtered"
            : "research.backlinks.figures.all",
        )
      }}
    </p>
    <p v-if="!summary.hasData" class="mt-3 text-[15px] font-medium text-fg">
      {{
        t("research.backlinks.state.noData", { target: summary.target.display })
      }}
    </p>
    <template v-else>
      <dl class="mt-4 grid grid-cols-2 gap-y-6 md:grid-cols-4">
        <div
          v-for="cell in cells"
          :key="cell.key"
          class="border-line-soft px-6 odd:pl-0 max-md:even:border-l md:border-l md:[&:nth-child(4n+1)]:border-l-0 md:[&:nth-child(4n+1)]:pl-0"
        >
          <dt class="text-[13px] text-fg-2">{{ cell.label }}</dt>
          <dd class="mt-1 text-[26px] font-medium text-fg tabular-nums">
            <template v-if="cell.value !== null">{{ cell.value }}</template>
            <span
              v-else
              class="text-fg-3"
              :aria-label="t('research.backlinks.figures.missing')"
              >–</span
            >
          </dd>
        </div>
      </dl>
      <p v-if="scopeNote" class="mt-4 text-[13px] text-fg-2">{{ scopeNote }}</p>
    </template>
  </RhCard>
</template>
