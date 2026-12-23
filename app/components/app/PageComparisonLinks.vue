<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { usePageComparisonBacklinks } from "~/composables/usePageComparisonBacklinks";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { formatTimestampDay } from "~~/shared/utils/detail-format";
import {
  backlinksFetchedAt,
  buildLinksRows,
  hasBacklinkRead,
} from "~~/shared/utils/page-comparison-rows-details";

const props = defineProps<{ cmp: PageComparisonDto; projectId: string }>();
const emit = defineEmits<{ reload: [] }>();

const { t, locale } = useI18n();
const money = useMoney();

const comparisonId = computed(() => props.cmp.id);
const backlinks = usePageComparisonBacklinks(
  props.projectId,
  comparisonId,
  () => emit("reload"),
);
const { paid, priceText, refresh, failures } = backlinks;
/* The bar sits under the button that opened it: the reload button in the top
   bar, or the load button in the last row. */
const barUnderReload = computed(() => read.value && refresh.value);

const cols = computed(() => props.cmp.pages.length as 2 | 3);
const rows = computed(() => buildLinksRows(props.cmp, t, locale.value));
const read = computed(() => hasBacklinkRead(props.cmp));
const hint = computed(() => {
  const at = backlinksFetchedAt(props.cmp);
  return read.value && at
    ? t("pageComparison.links.asOf", {
        date: formatTimestampDay(at, locale.value),
      })
    : undefined;
});

/* The price is asked on a paid route, which a viewer may not call. */
const { can } = useProjectCapabilities(() => props.projectId);
const loadPrice = (refreshing: boolean) => {
  if (can("project.spend")) return backlinks.loadPrice(refreshing);
};
onMounted(() => loadPrice(read.value));
watch(read, (value) => loadPrice(value));

const barRows = computed(() => {
  const quote = paid.estimate;
  if (!quote) return undefined;
  const units = quote.units ?? props.cmp.pages.length;
  return [
    money.row(
      t("pageComparison.links.usual", { n: units }),
      quote.expectedUsd,
      quote.units,
    ),
    money.row(t("pageComparison.links.max"), quote.maxUsd, quote.units, {
      max: true,
    }),
  ];
});

const failedLines = computed(() =>
  failures.value.map((failure) => {
    const domain =
      props.cmp.pages.find((page) => page.slot === failure.slot)?.domain ?? "";
    return failure.text
      ? `${domain}: ${failure.text}`
      : t("pageComparison.links.pageFailed", { domain });
  }),
);

const BUTTON =
  "inline-flex h-7 cursor-pointer items-center gap-2 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-default disabled:opacity-50";
</script>

<template>
  <AppPageComparisonCard
    id="links"
    :title="t('pageComparison.sections.links')"
    :hint="hint"
  >
    <template v-if="read" #controls>
      <AppCapabilityGate
        capability="project.spend"
        :label="t('pageComparison.links.reload')"
      >
        <button
          type="button"
          :class="[BUTTON, 'bg-raised text-fg hover:bg-btn-hover']"
          :disabled="
            !!paid.blocked ||
            paid.phase === 'estimating' ||
            paid.phase === 'running'
          "
          data-backlinks-reload
          @click="backlinks.open(true)"
        >
          {{ t("pageComparison.links.reload") }}
          <span
            v-if="priceText"
            class="border-l border-line pl-2 font-normal text-fg-2"
            >{{ priceText }}</span
          >
        </button>
      </AppCapabilityGate>
      <div v-if="barUnderReload && paid.phase !== 'closed'" class="basis-full">
        <AppPaidActionConfirm
          :action="paid"
          layout="stacked"
          :title="t('pageComparison.links.confirmTitle')"
          :verb="t('pageComparison.links.verb')"
          :rows="barRows"
          up-to
          :block-note="paid.blocked?.kind === 'accountMonth'"
        />
      </div>
    </template>
    <AppPageComparisonRow
      v-for="row in rows"
      :key="row.key"
      :row="row"
      :cols="cols"
    >
      <template v-if="!read && row.key === 'referringDomains'" #label-action>
        <AppCapabilityGate
          capability="project.spend"
          :label="t('pageComparison.links.load')"
        >
          <button
            type="button"
            :class="[BUTTON, 'bg-fg text-on-fg hover:bg-fg/90']"
            :disabled="
              !!paid.blocked ||
              paid.phase === 'estimating' ||
              paid.phase === 'running'
            "
            data-backlinks-load
            @click="backlinks.open(false)"
          >
            {{ t("pageComparison.links.load") }}
            <span
              v-if="priceText"
              class="border-l border-on-fg/30 pl-2 font-normal"
              >{{ priceText }}</span
            >
          </button>
        </AppCapabilityGate>
      </template>
    </AppPageComparisonRow>
    <ul
      v-if="failedLines.length"
      role="alert"
      class="my-3 space-y-1 text-[13.5px] break-words text-red"
    >
      <li v-for="line in failedLines" :key="line">{{ line }}</li>
    </ul>
    <div
      v-if="!barUnderReload && paid.phase !== 'closed'"
      class="my-3 md:max-w-[50%]"
    >
      <AppPaidActionConfirm
        :action="paid"
        layout="stacked"
        :title="t('pageComparison.links.confirmTitle')"
        :verb="t('pageComparison.links.verb')"
        :rows="barRows"
        up-to
        :block-note="paid.blocked?.kind === 'accountMonth'"
      />
    </div>
  </AppPageComparisonCard>
</template>
