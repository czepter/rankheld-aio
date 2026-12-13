<script setup lang="ts">
/*
 * What the SERP tracking knows about a keyword, in the panel of Striking
 * Distance: both devices, the search volume and, where something is missing,
 * the action to track it with the price of the first measurement.
 */
import { stampText } from "~/utils/gsc-period";
import { formatInt } from "~/utils/prototype-format";
import { CHANGE_CLASS, serpPositionChange } from "~/utils/search-chances";
import type {
  StrikingDistanceSerp,
  StrikingDistanceSerpDevice,
} from "~~/shared/types/striking-distance";

const props = defineProps<{
  projectId: string;
  keyword: string;
  /** `null`: the project does not track the keyword. */
  serp: StrikingDistanceSerp | null;
  /** The title line with the schedule; the SERP-Keywords panel has none. */
  heading?: boolean;
}>();
const emit = defineEmits<{ tracked: [] }>();

const { t, locale } = useI18n();

/** The device that is not tracked yet, when the other one is. */
const missing = computed<"desktop" | "mobile" | null>(() => {
  if (!props.serp) return null;
  if (!props.serp.mobile) return "mobile";
  return props.serp.desktop ? null : "desktop";
});

const whole = useTrackEstimate(props.projectId, () =>
  props.serp ? [] : [props.keyword],
);
const other = useTrackEstimate(
  props.projectId,
  () => (missing.value ? [props.keyword] : []),
  () => missing.value ?? undefined,
);

const price = computed(() => {
  if (!whole.first.value) return null;
  return whole.monthly.value
    ? t("chances.serp.price", {
        first: whole.first.value,
        monthly: whole.monthly.value,
      })
    : t("chances.serp.priceFirst", { first: whole.first.value });
});

const schedule = computed(() => {
  const serp = props.serp;
  if (!serp) return t("chances.serp.notTracked");
  const frequency = t(
    `serp.keywordsPage.frequencyLabels.${serp.fetchFrequency}`,
  ).toLocaleLowerCase(locale.value);
  return serp.lastMeasuredAt
    ? t("chances.serp.schedule", {
        frequency,
        date: stampText(serp.lastMeasuredAt, locale.value).split(",")[0],
      })
    : t("chances.serp.scheduleNew", { frequency });
});

const devices = computed(() => [
  {
    key: "desktop" as const,
    label: t("chances.serp.desktop"),
    value: props.serp?.desktop ?? null,
  },
  {
    key: "mobile" as const,
    label: t("chances.serp.mobile"),
    value: props.serp?.mobile ?? null,
  },
]);

const change = (device: StrikingDistanceSerpDevice) =>
  serpPositionChange(device.change);
</script>

<template>
  <div class="rounded-lg bg-raised px-4 py-3.5">
    <div
      v-if="heading || !serp"
      class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
    >
      <h3 class="text-sm font-medium text-fg">
        {{ $t("chances.serp.title") }}
      </h3>
      <span class="text-[12.5px] text-fg-3">{{
        serp ? schedule : $t("chances.serp.notTracked")
      }}</span>
    </div>

    <div
      v-if="!serp"
      class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1"
    >
      <AppTrackKeywordDialog
        :project-id="projectId"
        :initial-keywords="[keyword]"
        :trigger-label="$t('chances.serp.track')"
        trigger-variant="secondary"
        @tracked="emit('tracked')"
      />
      <span v-if="price" class="text-[12.5px] text-fg-2">{{ price }}</span>
    </div>

    <dl
      v-else
      class="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-x-4 gap-y-3"
      :class="heading ? 'mt-3' : ''"
    >
      <div v-for="device in devices" :key="device.key" class="min-w-0">
        <dt class="text-[12.5px] text-fg-3">{{ device.label }}</dt>
        <dd v-if="device.value" class="mt-0.5 text-[19px] tabular-nums text-fg">
          <template v-if="device.value.position !== null">
            {{ device.value.position }}
            <span
              v-if="change(device.value)"
              class="ml-0.5 text-[12.5px]"
              :class="CHANGE_CLASS[change(device.value)!.tone]"
              >{{ change(device.value)!.text }}</span
            >
          </template>
          <span v-else class="text-sm text-fg-3">{{
            $t("chances.serp.pending")
          }}</span>
        </dd>
        <dd v-else class="mt-0.5 text-sm">
          <span class="block text-fg-3">{{
            $t("chances.serp.notTracked")
          }}</span>
          <AppTrackKeywordDialog
            v-if="missing === device.key"
            :project-id="projectId"
            :initial-keywords="[keyword]"
            :initial-device="device.key"
            :trigger-label="
              $t(
                device.key === 'mobile'
                  ? 'chances.serp.trackMobile'
                  : 'chances.serp.trackDesktop',
              )
            "
            trigger-variant="link"
            @tracked="emit('tracked')"
          />
          <span
            v-if="missing === device.key && other.monthly.value"
            class="block text-[12.5px] text-fg-3"
            >{{
              $t("chances.serp.perMonth", { amount: other.monthly.value })
            }}</span
          >
        </dd>
      </div>
      <div class="min-w-0">
        <dt class="text-[12.5px] text-fg-3">{{ $t("chances.serp.volume") }}</dt>
        <dd class="mt-0.5 text-[19px] tabular-nums text-fg">
          <template v-if="serp.searchVolume !== null">{{
            formatInt(serp.searchVolume, locale)
          }}</template>
          <span v-else class="text-sm text-fg-3">–</span>
        </dd>
      </div>
    </dl>
  </div>
</template>
