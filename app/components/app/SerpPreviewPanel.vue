<script setup lang="ts">
/*
 * The result page of one keyword in a panel over research or saved keywords.
 * A stored preview shows at once; a new one asks for its price first.
 */
import { computed, nextTick, ref, watch } from "vue";

import AppPaidActionConfirm from "~/components/app/PaidActionConfirm.vue";
import type { PaidAction } from "~/composables/usePaidAction";
import { useSerpPreviewRun } from "~/composables/useSerpPreviewRun";
import type { SerpPreviewDepth } from "~~/shared/utils/serp-preview";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
}>();
defineEmits<{ saved: []; tracked: [] }>();

const { t } = useI18n();
const { market } = useMarketNames();

const device = ref<SerpKeywordDevice>("desktop");
const depth = ref<SerpPreviewDepth>(10);

const request = () => ({
  keyword: props.keyword,
  locationCode: props.locationCode,
  languageCode: props.languageCode,
  device: device.value,
  depth: depth.value,
});
const { preview, pollFailed, resumePolling, paid, start, renew, clear } =
  useSerpPreviewRun(props.projectId, request);

const shownFits = () =>
  preview.value !== null &&
  preview.value.device === device.value &&
  preview.value.depth === depth.value;

watch(
  () => [open.value, props.keyword, props.locationCode, props.languageCode],
  async () => {
    clear();
    device.value = "desktop";
    depth.value = 10;
    if (!open.value || !props.keyword) {
      paid.cancel();
      return;
    }
    await nextTick();
    await start();
  },
  { immediate: true },
);

/* Back to what is on screen when the price is declined. */
const action = computed<PaidAction>(() => ({
  phase: paid.phase,
  estimate: paid.estimate,
  priceChange: paid.priceChange,
  error: paid.error,
  blocked: paid.blocked,
  limit: paid.limit,
  warning: paid.warning,
  open: paid.open,
  confirm: paid.confirm,
  cancel: () => {
    if (!paid.cancel() || !preview.value) return;
    device.value = preview.value.device;
    depth.value = preview.value.depth;
  },
}));

async function choose(next: {
  device?: SerpKeywordDevice;
  depth?: SerpPreviewDepth;
}) {
  device.value = next.device ?? device.value;
  depth.value = next.depth ?? depth.value;
  if (shownFits()) paid.cancel();
  else await start();
}

const devices = computed(() => [
  { value: "desktop", label: t("serp.device.desktop") },
  { value: "mobile", label: t("serp.device.mobile") },
]);
const depths = computed(() =>
  [10, 100].map((value) => ({
    value: String(value),
    label: t("research.serpPreview.top", { depth: value }),
  })),
);
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent class="w-full! gap-0 bg-card p-0 sm:max-w-[600px]!">
      <div class="flex flex-col gap-3 px-6 pt-5 pb-4">
        <SheetTitle
          class="pr-10 font-serif text-[23px] font-normal break-words"
          >{{ keyword }}</SheetTitle
        >
        <SheetDescription class="sr-only">{{
          $t("research.serpPreview.title")
        }}</SheetDescription>
        <div>
          <RhChip>{{ market(locationCode, languageCode) }}</RhChip>
        </div>
        <div class="flex flex-wrap gap-3">
          <RhSegmented
            :model-value="device"
            :options="devices"
            :label="$t('research.keywords.track.device')"
            @update:model-value="
              (value: string) => choose({ device: value as SerpKeywordDevice })
            "
          />
          <RhSegmented
            :model-value="String(depth)"
            :options="depths"
            :label="$t('research.serpPreview.depth')"
            @update:model-value="
              (value: string) =>
                choose({ depth: Number(value) as SerpPreviewDepth })
            "
          />
        </div>
      </div>

      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
        <AppPaidActionConfirm
          :action="action"
          :title="
            depth === 100
              ? $t('research.serpPreview.loadTop100')
              : $t('research.serpPreview.load')
          "
          :subtitle="$t('research.serpPreview.duration', { depth })"
          :verb="$t('research.serpPreview.verb')"
        />
        <AppSerpPreviewResult
          v-if="preview"
          :project-id="projectId"
          :preview="preview"
          :poll-failed="pollFailed"
          @poll="resumePolling"
          @refresh="renew()"
        />
        <RhButton
          v-else-if="paid.phase === 'closed'"
          class="self-start"
          @click="start()"
        >
          {{ $t("research.serpPreview.load") }}
        </RhButton>
      </div>

      <div
        class="flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-3.5"
      >
        <AppSerpPreviewActions
          :project-id="projectId"
          :keyword="keyword"
          :location-code="locationCode"
          :language-code="languageCode"
          :preview-cuid="preview?.rows.length ? preview.cuid : null"
          @saved="$emit('saved')"
          @tracked="$emit('tracked')"
        />
        <button
          v-if="depth === 10"
          type="button"
          class="cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
          @click="choose({ depth: 100 })"
        >
          {{ $t("research.serpPreview.loadTop100") }}
        </button>
      </div>
    </SheetContent>
  </Sheet>
</template>
