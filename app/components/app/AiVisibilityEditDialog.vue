<script setup lang="ts">
/* A new wording is a new version: the old answers stay with the old one. */
import { computed, ref, watch } from "vue";

import { aiVisibilityApi } from "~/composables/useAiVisibility";
import { formatLongDay } from "~/utils/ai-visibility";
import type { AiVisibilityQuestionDto } from "~~/shared/types/ai-visibility";
import {
  AI_VISIBILITY_MAX_QUESTION_LENGTH,
  AI_VISIBILITY_MIN_QUESTION_LENGTH,
} from "~~/shared/utils/ai-visibility";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  question: AiVisibilityQuestionDto | null;
  nextRun: string;
  /** The page focuses the question after the action, not the opener. */
  handsFocus?: boolean;
}>();
const emit = defineEmits<{ saved: [question: AiVisibilityQuestionDto] }>();

const { t, locale } = useI18n();
const text = ref("");
const saving = ref(false);
const failed = ref(false);

/*
 * Closed by a finished action, the page puts the keyboard on the question it
 * changed (RANKH-133 3); the dialog must not send it back to its opener then.
 */
let handedOff = false;
const keepFocus = (event: Event) => {
  if (handedOff && props.handsFocus) event.preventDefault();
};

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    handedOff = false;
    text.value = props.question?.text ?? "";
    failed.value = false;
  },
  { immediate: true },
);

const length = computed(() => text.value.trim().length);
const error = computed(() =>
  length.value < AI_VISIBILITY_MIN_QUESTION_LENGTH ||
  length.value > AI_VISIBILITY_MAX_QUESTION_LENGTH
    ? t("aiVisibility.setup.errors.questionLength", {
        min: AI_VISIBILITY_MIN_QUESTION_LENGTH,
        max: AI_VISIBILITY_MAX_QUESTION_LENGTH,
      })
    : null,
);

async function save() {
  const question = props.question;
  if (!question || error.value || saving.value) return;
  if (text.value.trim() === question.text) {
    open.value = false;
    return;
  }
  saving.value = true;
  failed.value = false;
  try {
    const saved = await $fetch<AiVisibilityQuestionDto>(
      `${aiVisibilityApi(props.projectId)}/questions/${encodeURIComponent(question.cuid)}`,
      { method: "PATCH", body: { text: text.value.trim() } },
    );
    handedOff = true;
    open.value = false;
    emit("saved", saved);
  } catch {
    failed.value = true;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="max-h-[90vh] max-w-lg overflow-y-auto"
      @close-auto-focus="keepFocus"
    >
      <DialogHeader>
        <DialogTitle class="font-serif text-[21px] font-normal">{{
          t("aiVisibility.edit.title")
        }}</DialogTitle>
        <DialogDescription>{{
          t("aiVisibility.edit.hint", {
            date: formatLongDay(nextRun, locale),
          })
        }}</DialogDescription>
      </DialogHeader>
      <form novalidate class="space-y-4" @submit.prevent="save">
        <div>
          <label
            for="aiv-edit"
            class="mb-1.5 block text-sm font-medium text-fg"
          >
            {{ t("aiVisibility.add.label") }}
          </label>
          <textarea
            id="aiv-edit"
            v-model="text"
            rows="2"
            :maxlength="AI_VISIBILITY_MAX_QUESTION_LENGTH"
            class="block w-full resize-none rounded-md border border-line bg-field px-3 py-2 text-sm text-fg [field-sizing:content] focus-visible:outline-2 focus-visible:outline-ring/50 aria-invalid:border-red max-sm:text-base"
            :aria-invalid="error ? 'true' : undefined"
            :aria-describedby="error ? 'aiv-edit-error' : undefined"
          />
          <p
            v-if="error"
            id="aiv-edit-error"
            class="mt-1.5 text-[13.5px] text-red"
          >
            {{ error }}
          </p>
        </div>
        <p v-if="failed" role="alert" class="text-sm text-red">
          {{ t("aiVisibility.actions.failed") }}
        </p>
        <div class="flex justify-end gap-2 max-sm:flex-col-reverse">
          <RhButton variant="secondary" @click="open = false">
            {{ t("aiVisibility.actions.cancel") }}
          </RhButton>
          <RhButton :disabled="!!error || saving" @click="save">
            {{ t("aiVisibility.actions.save") }}
          </RhButton>
        </div>
      </form>
    </DialogContent>
  </Dialog>
</template>
