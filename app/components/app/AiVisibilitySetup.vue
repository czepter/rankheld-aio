<script setup lang="ts">
/*
 * Setting up AI visibility: questions, brand, market, then the paid bar. The
 * steps run in an order that costs nothing until the last: the settings are
 * saved switched off, the questions are created, and only then is the check
 * switched on with the consent to the month the reader saw. A failed step
 * keeps every entry, and a second try does not create a question twice.
 */
import { computed, nextTick, onMounted, ref, watch } from "vue";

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
  brandDomain,
  draftAfterRemoving,
  engineList,
  firstSetupError,
  focusFirst,
  focusable,
  formatLongDay,
  nextRunDay,
  orderEngines,
  splitVariants,
  type FocusRef,
} from "~/utils/ai-visibility";
import type {
  AiVisibilityCostPreviewDto,
  AiVisibilityQuestionDto,
  AiVisibilitySettingsViewDto,
} from "~~/shared/types/ai-visibility";
import {
  AI_VISIBILITY_MAX_QUESTION_LENGTH,
  AI_VISIBILITY_MIN_QUESTION_LENGTH,
} from "~~/shared/utils/ai-visibility";

const props = defineProps<{
  projectId: string;
  view: AiVisibilitySettingsViewDto;
  /** Questions that already exist, e.g. when it was switched off. */
  questions: AiVisibilityQuestionDto[];
  /** The project's domain; it always counts as the brand. */
  domain: string | null;
}>();
const emit = defineEmits<{
  enabled: [view: AiVisibilitySettingsViewDto];
  /** The switched-on AI searches changed while the bar was open. */
  stale: [view: AiVisibilitySettingsViewDto];
}>();

const { t, locale } = useI18n();
const money = useMoney();
const api = aiVisibilityApi(props.projectId);
const max = computed(() => props.view.maxActiveQuestions);

/* ── The draft ─────────────────────────────────────────────────────── */

type Draft = {
  id: number;
  text: string;
  /** Set once the question exists on the server. */
  cuid?: string;
  /** The text the server has for it. */
  saved?: string;
};

let nextId = 0;
const active = props.questions.filter((item) => item.state === "active");
const drafts = ref<Draft[]>(
  active.length
    ? active.map((item) => ({
        id: ++nextId,
        text: item.text,
        cuid: item.cuid,
        saved: item.text,
      }))
    : [{ id: ++nextId, text: "" }],
);
/*
 * Questions taken out of the draft. Those that existed when the setup opened
 * keep their answers and are paused; only questions created here are deleted.
 */
const dropped = ref<string[]>([]);
const existing = new Set(props.questions.map((item) => item.cuid));

const brandName = ref(props.view.settings.brandName);
const variants = ref(props.view.settings.brandVariants.join(", "));
const locationCode = ref<number | null>(props.view.settings.locationCode);
const languageCode = ref<string | null>(props.view.settings.languageCode);

const full = computed(() => drafts.value.length >= max.value);

/* The fields the keyboard is sent to (RANKH-133 3, 4). */
const questionFields = new Map<number, FocusRef>();
const setQuestionField = (id: number, element: unknown) => {
  if (element) questionFields.set(id, element as FocusRef);
  else questionFields.delete(id);
};
const brandField = ref<FocusRef>(null);
const submitButton = ref<FocusRef>(null);

async function focusQuestion(id: number | undefined) {
  await nextTick();
  if (id !== undefined) focusFirst(questionFields.get(id));
}

/* Opened by "Fragen anlegen" or "Wieder einschalten", whose button is gone
   now: the keyboard starts in the first question. */
onMounted(() => focusQuestion(drafts.value[0]?.id));

async function addDraft() {
  if (full.value) return;
  const id = ++nextId;
  drafts.value.push({ id, text: "" });
  await focusQuestion(id);
}

/* The keyboard stays in the list: on the question that moved up, else the
   last one, and on a new empty one when the last was taken out. */
async function removeDraft(id: number) {
  const index = drafts.value.findIndex((item) => item.id === id);
  const draft = drafts.value[index];
  if (draft?.cuid) dropped.value.push(draft.cuid);
  drafts.value = drafts.value.filter((item) => item.id !== id);
  if (!drafts.value.length) drafts.value.push({ id: ++nextId, text: "" });
  await focusQuestion(draftAfterRemoving(drafts.value, index)?.id);
}

/* ── Checks before anything is priced ─────────────────────────────── */

const tried = ref(false);
const questionError = (draft: Draft) => {
  if (!tried.value) return null;
  const length = draft.text.trim().length;
  if (!length) return t("aiVisibility.setup.errors.question");
  if (
    length < AI_VISIBILITY_MIN_QUESTION_LENGTH ||
    length > AI_VISIBILITY_MAX_QUESTION_LENGTH
  ) {
    return t("aiVisibility.setup.errors.questionLength", {
      min: AI_VISIBILITY_MIN_QUESTION_LENGTH,
      max: AI_VISIBILITY_MAX_QUESTION_LENGTH,
    });
  }
  return null;
};
const brandError = computed(() =>
  tried.value && !brandName.value.trim()
    ? t("aiVisibility.setup.errors.brand")
    : null,
);
const marketError = ref<string | null>(null);
const valid = computed(
  () =>
    !!brandName.value.trim() &&
    drafts.value.every((draft) => {
      const length = draft.text.trim().length;
      return (
        length >= AI_VISIBILITY_MIN_QUESTION_LENGTH &&
        length <= AI_VISIBILITY_MAX_QUESTION_LENGTH
      );
    }),
);

/* ── The paid bar ─────────────────────────────────────────────────── */

const preview = ref<AiVisibilityCostPreviewDto | null>(null);
const input = () => ({
  count: drafts.value.length,
  market: [locationCode.value, languageCode.value],
});

const settingsBody = (enabled: boolean) => ({
  enabled,
  locationCode: locationCode.value!,
  languageCode: languageCode.value!,
  brandName: brandName.value.trim(),
  brandVariants: splitVariants(variants.value),
});

async function saveQuestions() {
  /* A failure stops switching on; what is left stays for the next try. */
  while (dropped.value.length) {
    const cuid = dropped.value[0]!;
    const url = `${api}/questions/${encodeURIComponent(cuid)}`;
    await $fetch(
      url,
      existing.has(cuid)
        ? { method: "PATCH", body: { state: "paused" } }
        : { method: "DELETE" },
    );
    dropped.value.shift();
  }
  for (const draft of drafts.value) {
    const text = draft.text.trim();
    if (!draft.cuid) {
      const created = await $fetch<AiVisibilityQuestionDto>(
        `${api}/questions`,
        { method: "POST", body: { text } },
      );
      draft.cuid = created.cuid;
      draft.saved = created.text;
    } else if (draft.saved !== text) {
      await $fetch(`${api}/questions/${encodeURIComponent(draft.cuid)}`, {
        method: "PATCH",
        body: { text },
      });
      draft.saved = text;
    }
  }
}

const paid = usePaidAction({
  projectId: props.projectId,
  input,
  estimate: async ({ count }) => {
    const answer = await fetchAiVisibilityCost(props.projectId, count);
    preview.value = answer;
    return monthEstimate(answer);
  },
  run: async (_input, consent) => {
    marketError.value = null;
    try {
      /* Saved switched off first: nothing is asked, nothing is paid. */
      await $fetch(`${api}/settings`, {
        method: "PUT",
        body: settingsBody(false),
      });
      await saveQuestions();
    } catch (error) {
      if (errorCode(error) === "invalid_market") {
        marketError.value = t("aiVisibility.setup.errors.market");
      }
      throw error;
    }
    try {
      return await $fetch<AiVisibilitySettingsViewDto>(`${api}/settings`, {
        method: "PUT",
        /* The AI searches the shown amount included. */
        body: {
          ...settingsBody(true),
          engines: preview.value!.engines,
          ...consent,
        },
      });
    } catch (error) {
      if (errorCode(error) === "engines_changed") {
        emit(
          "stale",
          await $fetch<AiVisibilitySettingsViewDto>(`${api}/settings`),
        );
      }
      throw error;
    }
  },
  onDone: (view) => emit("enabled", view),
  errorText: (error) => {
    if (error instanceof AiVisibilityPriceMissing) {
      return t("aiVisibility.priceMissing");
    }
    switch (errorCode(error)) {
      case "engines_changed":
        return t("aiVisibility.enginesChanged");
      case "invalid_market":
        return t("aiVisibility.setup.errors.market");
      case "too_many_questions":
        return t("aiVisibility.setup.errors.tooMany", { max: max.value });
      case "invalid_question":
        return t("aiVisibility.setup.errors.questionLength", {
          min: AI_VISIBILITY_MIN_QUESTION_LENGTH,
          max: AI_VISIBILITY_MAX_QUESTION_LENGTH,
        });
      default:
        return `${t("aiVisibility.setup.failedTitle")}. ${t("aiVisibility.setup.failedText")}`;
    }
  },
});

async function submit() {
  tried.value = true;
  if (!valid.value) {
    /* The first field with an error takes the keyboard (RANKH-133 4). */
    const field = firstSetupError(drafts.value, brandName.value, {
      min: AI_VISIBILITY_MIN_QUESTION_LENGTH,
      max: AI_VISIBILITY_MAX_QUESTION_LENGTH,
    });
    await nextTick();
    if (field === "brand") focusFirst(brandField.value);
    else if (field) focusFirst(questionFields.get(field.question));
    return;
  }
  void paid.open();
}

/* "Abbrechen" in the bar: back to the button it replaced (RANKH-133 3). */
const returnFocus = () => focusable(submitButton.value);

/*
 * The month in the card before the bar opens (RANKH-133 7): the same preview
 * the bar asks for, always in dollars. Only the newest answer is shown.
 */
const cardPreview = ref<AiVisibilityCostPreviewDto | null>(null);
let cardTicket = 0;
watch(
  () => drafts.value.length,
  async (count) => {
    const ticket = ++cardTicket;
    try {
      const answer = await fetchAiVisibilityCost(props.projectId, count);
      if (ticket === cardTicket) cardPreview.value = answer;
    } catch {
      if (ticket === cardTicket) cardPreview.value = null;
    }
  },
  { immediate: true },
);
const cardMonth = computed(() =>
  money.usdMax(cardPreview.value?.perMonth.maxUsd),
);

/* ── What the bar shows ───────────────────────────────────────────── */

const engineNames = computed(() =>
  orderEngines(props.view.engines).map((engine) =>
    t(`aiVisibility.engines.${engine}`),
  ),
);
const marketReady = computed(
  () => locationCode.value !== null && !!languageCode.value,
);

const rows = computed(() => {
  const quote = preview.value;
  if (!quote) return undefined;
  const questions = quote.activeQuestions;
  const engines = quote.engines.length;
  return [
    {
      label: t(
        "aiVisibility.setup.answersPerRun",
        { questions, engines },
        questions,
      ),
      value: t(
        "aiVisibility.setup.answers",
        { n: questions * engines },
        questions * engines,
      ),
    },
    money.row(
      /* This week may have had its run already: then it is next Monday's. */
      props.view.switchOnRunsNow
        ? t("aiVisibility.setup.firstRun")
        : t("aiVisibility.setup.firstRunOn", {
            date: formatLongDay(nextRunDay(new Date()), locale.value),
          }),
      quote.perRun.maxUsd,
      quote.perRun.units,
    ),
    money.row(
      t("aiVisibility.setup.thenWeekly"),
      quote.perRun.maxUsd,
      quote.perRun.units,
    ),
    money.row(
      t("aiVisibility.setup.perMonth"),
      quote.perMonth.maxUsd,
      quote.perMonth.units,
      { max: true },
    ),
  ];
});

const footRows = computed(() => {
  const free = preview.value?.projectMonth;
  if (!free?.limited || free.freeUsd === null) return undefined;
  return [
    {
      label:
        free.freeLimit === "account"
          ? t("aiVisibility.limit.freeAccount")
          : t("aiVisibility.limit.free"),
      value: money.usd(free.freeUsd) ?? "",
    },
  ];
});

const fits = computed(() => preview.value?.projectMonth.fits !== false);
const blockedText = computed(() => {
  const key = blockedByKey(preview.value?.projectMonth.blockedBy);
  return key ? t(key) : null;
});

const confirmText = computed(() => {
  const price = money.usdMax(preview.value?.perMonth.maxUsd);
  return price
    ? t("aiVisibility.setup.confirmMonth", { price })
    : t("aiVisibility.setup.verbPaid");
});

const variantsHint = computed(() => {
  const domain = brandDomain(props.domain);
  return domain
    ? t("aiVisibility.setup.variantsHint", { domain })
    : t("aiVisibility.setup.variantsHintNoDomain");
});
</script>

<template>
  <form
    class="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_320px]"
    novalidate
    @submit.prevent="submit"
  >
    <div class="min-w-0 space-y-[22px]">
      <div role="group" aria-labelledby="aiv-questions">
        <p id="aiv-questions" class="mb-1.5 text-sm font-medium text-fg">
          {{ t("aiVisibility.setup.questions") }}
        </p>
        <ol class="space-y-2">
          <li v-for="(draft, index) in drafts" :key="draft.id">
            <div class="flex items-center gap-1.5">
              <textarea
                :ref="(element) => setQuestionField(draft.id, element)"
                v-model="draft.text"
                rows="1"
                :maxlength="AI_VISIBILITY_MAX_QUESTION_LENGTH"
                class="block min-h-10 w-full resize-none rounded-md border border-line bg-field px-3 py-2 text-sm text-fg [field-sizing:content] focus-visible:outline-2 focus-visible:outline-ring/50 aria-invalid:border-red max-sm:min-h-16 max-sm:text-base"
                :aria-label="t('aiVisibility.setup.question', { n: index + 1 })"
                :aria-invalid="questionError(draft) ? 'true' : undefined"
                :aria-describedby="
                  questionError(draft) ? `aiv-q-error-${draft.id}` : undefined
                "
              />
              <button
                type="button"
                class="grid size-[34px] shrink-0 cursor-pointer place-items-center rounded-md text-fg-2 hover:bg-hover max-sm:size-11"
                :aria-label="
                  t('aiVisibility.setup.removeQuestion', { n: index + 1 })
                "
                @click="removeDraft(draft.id)"
              >
                <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
              </button>
            </div>
            <p
              v-if="questionError(draft)"
              :id="`aiv-q-error-${draft.id}`"
              class="mt-1.5 text-[13.5px] text-red"
            >
              {{ questionError(draft) }}
            </p>
          </li>
        </ol>
        <RhButton
          v-if="!full"
          variant="secondary"
          class="mt-2"
          @click="addDraft"
        >
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
          {{ t("aiVisibility.setup.addQuestion") }}
        </RhButton>
        <p class="mt-1.5 text-[13.5px] text-fg-2">
          {{ t("aiVisibility.setup.questionsHint", { max }) }}
        </p>
      </div>

      <div>
        <label for="aiv-brand" class="mb-1.5 block text-sm font-medium text-fg">
          {{ t("aiVisibility.setup.brand") }}
        </label>
        <input
          id="aiv-brand"
          ref="brandField"
          v-model="brandName"
          class="block h-10 w-full rounded-md border border-line bg-field px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring/50 aria-invalid:border-red max-sm:h-11 max-sm:text-base"
          autocomplete="organization"
          :aria-invalid="brandError ? 'true' : undefined"
          :aria-describedby="brandError ? 'aiv-brand-error' : undefined"
        />
        <p
          v-if="brandError"
          id="aiv-brand-error"
          class="mt-1.5 text-[13.5px] text-red"
        >
          {{ brandError }}
        </p>
      </div>

      <div>
        <label
          for="aiv-variants"
          class="mb-1.5 block text-sm font-medium text-fg"
        >
          {{ t("aiVisibility.setup.variants") }}
        </label>
        <input
          id="aiv-variants"
          v-model="variants"
          class="block h-10 w-full rounded-md border border-line bg-field px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring/50 max-sm:h-11 max-sm:text-base"
          aria-describedby="aiv-variants-hint"
        />
        <p id="aiv-variants-hint" class="mt-1.5 text-[13.5px] text-fg-2">
          {{ variantsHint }}
        </p>
      </div>

      <div>
        <p class="mb-1.5 text-sm font-medium text-fg">
          {{ t("aiVisibility.setup.market") }}
        </p>
        <AppMarketSelect
          v-model:location-code="locationCode"
          v-model:language-code="languageCode"
          :label="t('aiVisibility.setup.market')"
        />
        <p v-if="marketError" class="mt-1.5 text-[13.5px] text-red">
          {{ marketError }}
        </p>
      </div>
    </div>

    <aside class="rounded-xl bg-card p-5 shadow-card">
      <dl class="text-sm">
        <div class="flex justify-between gap-3 border-b border-line-soft py-2">
          <dt class="shrink-0 text-fg-2">
            {{ t("aiVisibility.setup.engines") }}
          </dt>
          <dd class="text-right text-fg">{{ engineNames.join(", ") }}</dd>
        </div>
        <div class="flex justify-between gap-3 border-b border-line-soft py-2">
          <dt class="shrink-0 text-fg-2">
            {{ t("aiVisibility.setup.rhythm") }}
          </dt>
          <dd class="text-right text-fg">
            {{ t("aiVisibility.setup.weekly") }}
          </dd>
        </div>
        <div class="flex justify-between gap-3 py-2" data-card-month>
          <dt class="shrink-0 text-fg-2">
            {{ t("aiVisibility.setup.perMonth") }}
          </dt>
          <dd class="text-right font-medium text-fg">
            {{ cardMonth ?? "–" }}
          </dd>
        </div>
      </dl>
      <div class="mt-4 space-y-3">
        <RhButton
          v-if="paid.phase === 'closed'"
          ref="submitButton"
          class="w-full justify-center"
          :disabled="!!paid.blocked || !marketReady"
          @click="submit"
        >
          {{ t("aiVisibility.setup.submit") }}
        </RhButton>
        <AppPaidActionConfirm
          :action="paid"
          layout="stacked"
          full-width-buttons
          block-note
          :title="t('aiVisibility.setup.confirmTitle')"
          :cancel-text="
            fits ? undefined : t('aiVisibility.setup.editQuestions')
          "
          :verb="t('aiVisibility.setup.verb')"
          :rows="rows"
          :foot-rows="footRows"
          :confirm-text="confirmText"
          :confirm-disabled="!fits"
          :return-focus="returnFocus"
        >
          <p class="mt-3 text-[13.5px] text-fg-2" data-privacy>
            {{
              t("aiVisibility.setup.privacy", {
                engines: engineList(
                  view.engines,
                  (engine) => t(`aiVisibility.engines.${engine}`),
                  locale,
                ),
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
              {{ t("aiVisibility.limit.shortText") }}
            </p>
            <AppAiVisibilityLimitHelp />
          </div>
        </AppPaidActionConfirm>
      </div>
    </aside>
  </form>
</template>
