<script setup lang="ts">
/*
 * "Frage hinzufügen": the text, then the paid bar with what the month costs
 * before and after. The bar is the only way to add.
 */
import { computed, ref, watch } from "vue";

import {
  aiVisibilityApi,
  errorCode,
  useOneMoreQuestion,
} from "~/composables/useAiVisibility";
import {
  engineList,
  focusable,
  formatLongDay,
  type FocusRef,
} from "~/utils/ai-visibility";
import type { AiVisibilityQuestionDto } from "~~/shared/types/ai-visibility";
import {
  AI_VISIBILITY_MAX_QUESTION_LENGTH,
  AI_VISIBILITY_MIN_QUESTION_LENGTH,
} from "~~/shared/utils/ai-visibility";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  activeNow: number;
  maxActive: number;
  nextRun: string;
  /** The AI searches switched on for this instance. */
  engines: readonly string[];
}>();
const emit = defineEmits<{ added: [question: AiVisibilityQuestionDto] }>();

const { t, locale } = useI18n();
const text = ref("");
const tried = ref(false);

const length = computed(() => text.value.trim().length);
const valid = computed(
  () =>
    length.value >= AI_VISIBILITY_MIN_QUESTION_LENGTH &&
    length.value <= AI_VISIBILITY_MAX_QUESTION_LENGTH,
);
const full = computed(() => props.activeNow >= props.maxActive);
const error = computed(() => {
  if (!tried.value || valid.value) return null;
  return length.value
    ? t("aiVisibility.setup.errors.questionLength", {
        min: AI_VISIBILITY_MIN_QUESTION_LENGTH,
        max: AI_VISIBILITY_MAX_QUESTION_LENGTH,
      })
    : t("aiVisibility.setup.errors.question");
});

const { paid, rows, fits, blockedText, confirmText } = useOneMoreQuestion({
  projectId: props.projectId,
  activeNow: () => props.activeNow,
  input: () => ({ text: text.value.trim() }),
  run: (body, consent) =>
    $fetch<AiVisibilityQuestionDto>(
      `${aiVisibilityApi(props.projectId)}/questions`,
      { method: "POST", body: { ...body, ...consent } },
    ),
  onDone: (question) => {
    handedOff = true;
    open.value = false;
    emit("added", question);
  },
  errorText: (failure) =>
    errorCode(failure) === "too_many_questions"
      ? t("aiVisibility.add.full", { max: props.maxActive })
      : undefined,
});

function submit() {
  tried.value = true;
  if (!valid.value || full.value) return;
  void paid.open();
}

/*
 * Closed by a finished action, the page puts the keyboard on the question it
 * changed (RANKH-133 3); the dialog must not send it back to its opener then.
 */
let handedOff = false;
const keepFocus = (event: Event) => {
  if (handedOff) event.preventDefault();
};

/* "Abbrechen" in the bar: back to "Hinzufügen", which the bar replaced. */
const submitButton = ref<FocusRef>(null);
const returnFocus = () => focusable(submitButton.value);

watch(open, (isOpen) => {
  if (isOpen) {
    handedOff = false;
    text.value = "";
    tried.value = false;
    return;
  }
  paid.cancel();
});
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="max-h-[90vh] max-w-lg overflow-y-auto"
      @close-auto-focus="keepFocus"
    >
      <DialogHeader>
        <DialogTitle class="font-serif text-[21px] font-normal">{{
          t("aiVisibility.add.title")
        }}</DialogTitle>
        <DialogDescription>{{
          t("aiVisibility.add.firstRun", {
            date: formatLongDay(nextRun, locale),
          })
        }}</DialogDescription>
      </DialogHeader>
      <p v-if="full" role="alert" class="text-sm text-fg-2" data-full>
        {{ t("aiVisibility.add.full", { max: maxActive }) }}
      </p>
      <form v-else novalidate class="space-y-4" @submit.prevent="submit">
        <div>
          <label for="aiv-new" class="mb-1.5 block text-sm font-medium text-fg">
            {{ t("aiVisibility.add.label") }}
          </label>
          <textarea
            id="aiv-new"
            v-model="text"
            rows="2"
            :maxlength="AI_VISIBILITY_MAX_QUESTION_LENGTH"
            class="block w-full resize-none rounded-md border border-line bg-field px-3 py-2 text-sm text-fg [field-sizing:content] focus-visible:outline-2 focus-visible:outline-ring/50 aria-invalid:border-red max-sm:text-base"
            :aria-invalid="error ? 'true' : undefined"
            :aria-describedby="error ? 'aiv-new-error' : 'aiv-new-hint'"
          />
          <p
            v-if="error"
            id="aiv-new-error"
            class="mt-1.5 text-[13.5px] text-red"
          >
            {{ error }}
          </p>
          <p v-else id="aiv-new-hint" class="mt-1.5 text-[13.5px] text-fg-2">
            {{
              t("aiVisibility.setup.privacy", {
                engines: engineList(
                  engines,
                  (engine) => t(`aiVisibility.engines.${engine}`),
                  locale,
                ),
              })
            }}
          </p>
        </div>
        <div v-if="paid.phase === 'closed'" class="flex justify-end gap-2">
          <RhButton variant="secondary" @click="open = false">
            {{ t("aiVisibility.actions.cancel") }}
          </RhButton>
          <RhButton
            ref="submitButton"
            :disabled="!!paid.blocked"
            @click="submit"
          >
            {{ t("aiVisibility.add.submit") }}
          </RhButton>
        </div>
        <AppPaidActionConfirm
          :action="paid"
          layout="stacked"
          block-note
          :title="t('aiVisibility.add.confirmTitle')"
          :verb="t('aiVisibility.add.verb')"
          :rows="rows"
          :confirm-text="
            confirmText(
              (price: string) => t('aiVisibility.add.confirmMonth', { price }),
              t('aiVisibility.add.verbPaid'),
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
              {{ t("aiVisibility.limit.nothingAdded") }}
            </p>
            <AppAiVisibilityLimitHelp />
          </div>
        </AppPaidActionConfirm>
      </form>
    </DialogContent>
  </Dialog>
</template>
