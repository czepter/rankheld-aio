<script setup lang="ts">
/*
 * AI searches switched on since the cost was confirmed (RANKH-129): they are
 * not asked until someone who may spend confirms the month of all of them.
 * Everyone else reads the notice, without a button. While a limit blocks
 * the button, the view's one `AppAiVisibilityLimitNote` says why.
 */
import { computed, ref } from "vue";

import {
  aiVisibilityApi,
  errorCode,
  AiVisibilityPriceMissing,
  blockedByKey,
  fetchAiVisibilityCost,
  monthEstimate,
} from "~/composables/useAiVisibility";
import { usePaidAction } from "~/composables/usePaidAction";
import {
  AI_VISIBILITY_LIMIT_NOTE_ID,
  engineList,
  focusable,
  pendingNoticeKeys,
  type FocusRef,
} from "~/utils/ai-visibility";
import type {
  AiVisibilityCostPreviewDto,
  AiVisibilitySettingsViewDto,
} from "~~/shared/types/ai-visibility";

const props = defineProps<{
  projectId: string;
  view: AiVisibilitySettingsViewDto;
  activeNow: number;
  canSpend: boolean;
}>();
const emit = defineEmits<{
  /** New settings: confirmed, or the selection changed meanwhile. */
  updated: [view: AiVisibilitySettingsViewDto];
  /** The month was confirmed; the notice goes, the page takes the focus. */
  confirmed: [];
}>();

const { t, locale } = useI18n();
const money = useMoney();
const api = aiVisibilityApi(props.projectId);

const names = (engines: readonly string[]) =>
  engineList(
    engines,
    (engine) => t(`aiVisibility.engines.${engine}`),
    locale.value,
  );

const preview = ref<AiVisibilityCostPreviewDto | null>(null);

const paid = usePaidAction({
  projectId: props.projectId,
  input: () => props.activeNow,
  estimate: async (activeQuestions) => {
    const answer = await fetchAiVisibilityCost(
      props.projectId,
      activeQuestions,
      "confirm",
    );
    preview.value = answer;
    return monthEstimate(answer);
  },
  run: async (_input, consent) => {
    try {
      return await $fetch<AiVisibilitySettingsViewDto>(`${api}/confirm`, {
        method: "POST",
        body: { engines: preview.value!.engines, ...consent },
      });
    } catch (error) {
      if (errorCode(error) === "engines_changed") {
        emit(
          "updated",
          await $fetch<AiVisibilitySettingsViewDto>(`${api}/settings`),
        );
      }
      throw error;
    }
  },
  onDone: (view) => {
    emit("updated", view);
    emit("confirmed");
  },
  errorText: (error) => {
    if (error instanceof AiVisibilityPriceMissing) {
      return t("aiVisibility.priceMissing");
    }
    return errorCode(error) === "engines_changed"
      ? t("aiVisibility.enginesChanged")
      : undefined;
  },
});

const rows = computed(() => {
  const quote = preview.value;
  if (!quote) return undefined;
  return [
    { label: t("aiVisibility.setup.engines"), value: names(quote.engines) },
    money.row(
      t("aiVisibility.setup.perMonth"),
      quote.perMonth.maxUsd,
      quote.perMonth.units,
      { max: true },
    ),
  ];
});

const fits = computed(() => preview.value?.projectMonth.fits !== false);
const blockedText = computed(() => {
  const key = blockedByKey(preview.value?.projectMonth.blockedBy);
  return key ? t(key) : null;
});

/* Who reads it, and whether there is anything to confirm (RANKH-133 8, 9). */
const keys = computed(() =>
  pendingNoticeKeys({
    canSpend: props.canSpend,
    activeNow: props.activeNow,
    othersRun: props.view.activeEngines.length > 0,
  }),
);

/* "Abbrechen": back to "KI-Suchen bestätigen", which the bar replaced. */
const openButton = ref<FocusRef>(null);
const returnFocus = () => focusable(openButton.value);

const confirmText = computed(() => {
  const price = money.usdMax(preview.value?.perMonth.maxUsd);
  return price
    ? t("aiVisibility.pending.confirmMonth", { price })
    : t("aiVisibility.pending.verbPaid");
});
</script>

<template>
  <div
    role="status"
    class="flex gap-3 rounded-md bg-amber-bg px-4 py-3.5 text-sm"
    data-note="pending-engines"
  >
    <Icon
      name="lucide:circle-pause"
      class="mt-0.5 size-4 shrink-0 text-amber"
      aria-hidden="true"
    />
    <div class="min-w-0 flex-1">
      <b class="block font-semibold text-fg" data-pending-title>{{
        t(
          keys.title,
          { engines: names(view.pendingEngines) },
          view.pendingEngines.length,
        )
      }}</b>
      <span class="text-fg-2" data-pending-text>{{ t(keys.text) }}</span>
      <!-- Without an active question there is no amount to confirm. -->
      <div v-if="canSpend && activeNow > 0" class="mt-3 space-y-2.5">
        <RhButton
          v-if="paid.phase === 'closed'"
          ref="openButton"
          variant="secondary"
          :disabled="!!paid.blocked"
          :aria-describedby="
            paid.blocked ? AI_VISIBILITY_LIMIT_NOTE_ID : undefined
          "
          data-confirm-engines
          @click="paid.open()"
        >
          {{ t("aiVisibility.pending.open") }}
        </RhButton>
        <AppPaidActionConfirm
          :action="paid"
          layout="stacked"
          :title="t('aiVisibility.pending.confirmTitle')"
          :verb="t('aiVisibility.pending.verb')"
          :rows="rows"
          :confirm-text="confirmText"
          :confirm-disabled="!fits"
          :return-focus="returnFocus"
        >
          <p v-if="preview" class="mt-3 text-[13.5px] text-fg-2" data-privacy>
            {{
              t("aiVisibility.setup.privacy", {
                engines: names(preview.engines),
              })
            }}
          </p>
          <div
            v-if="!fits"
            role="alert"
            class="mt-3 space-y-2.5 rounded-md bg-red-bg px-3.5 py-3 text-[13.5px] text-fg-2"
            data-limit-short
          >
            <p>
              <b class="font-medium text-fg">{{
                t("aiVisibility.limit.shortTitle")
              }}</b>
              {{ blockedText }}
              {{ t("aiVisibility.limit.nothingConfirmed") }}
            </p>
            <AppAiVisibilityLimitHelp />
          </div>
        </AppPaidActionConfirm>
      </div>
    </div>
  </div>
</template>
