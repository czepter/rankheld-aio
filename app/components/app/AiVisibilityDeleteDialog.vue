<script setup lang="ts">
/*
 * Deleting a question takes all its answers with it, so it asks first and
 * offers to pause instead.
 */
import { ref, watch } from "vue";

import { aiVisibilityApi } from "~/composables/useAiVisibility";
import type {
  AiVisibilityQuestionDetailDto,
  AiVisibilityQuestionDto,
} from "~~/shared/types/ai-visibility";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  question: AiVisibilityQuestionDto | null;
  /** Stored answers, when the caller knows; else it is asked for. */
  answers?: number | null;
  /** The page focuses the question after the action, not the opener. */
  handsFocus?: boolean;
}>();
const emit = defineEmits<{ deleted: [cuid: string]; pause: [] }>();

const { t } = useI18n();
const count = ref<number | null>(null);
const busy = ref(false);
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
  async (isOpen) => {
    if (!isOpen || !props.question) return;
    handedOff = false;
    failed.value = false;
    count.value = props.answers ?? null;
    if (count.value !== null) return;
    try {
      const detail = await $fetch<AiVisibilityQuestionDetailDto>(
        `${aiVisibilityApi(props.projectId)}/questions/${encodeURIComponent(props.question.cuid)}`,
      );
      count.value = detail.results.filter(
        (result) => result.state !== "pending",
      ).length;
    } catch {
      count.value = null;
    }
  },
  { immediate: true },
);

async function remove() {
  const question = props.question;
  if (!question || busy.value) return;
  busy.value = true;
  failed.value = false;
  try {
    await $fetch(
      `${aiVisibilityApi(props.projectId)}/questions/${encodeURIComponent(question.cuid)}`,
      { method: "DELETE" },
    );
    handedOff = true;
    open.value = false;
    emit("deleted", question.cuid);
  } catch {
    failed.value = true;
  } finally {
    busy.value = false;
  }
}

function pause() {
  handedOff = true;
  open.value = false;
  emit("pause");
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-lg" @close-auto-focus="keepFocus">
      <DialogHeader>
        <DialogTitle class="font-serif text-[21px] font-normal">{{
          t("aiVisibility.delete.title")
        }}</DialogTitle>
        <DialogDescription class="break-words">
          {{
            count
              ? t(
                  "aiVisibility.delete.text",
                  { question: question?.text ?? "", n: count },
                  count,
                )
              : t("aiVisibility.delete.textNoCount", {
                  question: question?.text ?? "",
                })
          }}
        </DialogDescription>
      </DialogHeader>
      <p v-if="failed" role="alert" class="text-sm text-red">
        {{ t("aiVisibility.actions.failed") }}
      </p>
      <div class="flex justify-end gap-2 max-sm:flex-col-reverse">
        <RhButton variant="secondary" :disabled="busy" @click="open = false">
          {{ t("aiVisibility.actions.cancel") }}
        </RhButton>
        <RhButton
          v-if="question?.state === 'active'"
          variant="secondary"
          :disabled="busy"
          @click="pause"
        >
          {{ t("aiVisibility.actions.pause") }}
        </RhButton>
        <RhButton
          variant="secondary"
          class="!bg-red-bg !text-red"
          :disabled="busy"
          data-delete-confirm
          @click="remove"
        >
          {{ t("aiVisibility.delete.confirm") }}
        </RhButton>
      </div>
    </DialogContent>
  </Dialog>
</template>
