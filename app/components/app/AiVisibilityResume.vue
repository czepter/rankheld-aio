<script setup lang="ts">
/*
 * "Fortsetzen" for a paused question, with the paid bar right under it: a
 * resumed question is asked, and paid, every week again. While a limit
 * blocks it, the view's one `AppAiVisibilityLimitNote` says why.
 */
import {
  aiVisibilityApi,
  errorCode,
  useOneMoreQuestion,
} from "~/composables/useAiVisibility";
import {
  AI_VISIBILITY_LIMIT_NOTE_ID,
  focusable,
  formatLongDay,
  nextRunDay,
  type FocusRef,
} from "~/utils/ai-visibility";
import type { AiVisibilityQuestionDto } from "~~/shared/types/ai-visibility";

const props = defineProps<{
  projectId: string;
  question: AiVisibilityQuestionDto;
  activeNow: number;
  maxActive: number;
}>();
const emit = defineEmits<{ resumed: [question: AiVisibilityQuestionDto] }>();

const { t, locale } = useI18n();
const full = computed(() => props.activeNow >= props.maxActive);

const { paid, rows, fits, blockedText, confirmText } = useOneMoreQuestion({
  projectId: props.projectId,
  activeNow: () => props.activeNow,
  nextCheck: () => formatLongDay(nextRunDay(new Date()), locale.value),
  run: (_input: undefined, consent) =>
    $fetch<AiVisibilityQuestionDto>(
      `${aiVisibilityApi(props.projectId)}/questions/${encodeURIComponent(props.question.cuid)}`,
      { method: "PATCH", body: { state: "active", ...consent } },
    ),
  onDone: (question) => emit("resumed", question),
  errorText: (failure) =>
    errorCode(failure) === "too_many_questions"
      ? t("aiVisibility.add.full", { max: props.maxActive })
      : undefined,
});

/* "Abbrechen": back to "Fortsetzen", which the bar replaced. */
const resumeButton = ref<FocusRef>(null);
const returnFocus = () => focusable(resumeButton.value);
</script>

<template>
  <AppCapabilityGate
    capability="project.spend"
    :label="t('aiVisibility.actions.resume')"
  >
    <div class="space-y-2.5">
      <RhButton
        v-if="paid.phase === 'closed'"
        ref="resumeButton"
        variant="secondary"
        :disabled="!!paid.blocked || full"
        :aria-describedby="
          paid.blocked ? AI_VISIBILITY_LIMIT_NOTE_ID : undefined
        "
        data-resume
        @click="paid.open()"
      >
        <Icon name="lucide:play" class="size-3.5" aria-hidden="true" />
        {{ t("aiVisibility.actions.resume") }}
      </RhButton>
      <p v-if="full" class="text-[13px] text-fg-2">
        {{ t("aiVisibility.add.full", { max: maxActive }) }}
      </p>
      <AppPaidActionConfirm
        :action="paid"
        layout="stacked"
        :title="t('aiVisibility.resume.confirmTitle')"
        :verb="t('aiVisibility.resume.verb')"
        :rows="rows"
        :confirm-text="
          confirmText(
            (price: string) => t('aiVisibility.resume.confirmMonth', { price }),
            t('aiVisibility.resume.verbPaid'),
          )
        "
        :confirm-disabled="!fits"
        :return-focus="returnFocus"
      >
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
            {{ t("aiVisibility.limit.nothingResumed") }}
          </p>
          <AppAiVisibilityLimitHelp />
        </div>
      </AppPaidActionConfirm>
    </div>
  </AppCapabilityGate>
</template>
