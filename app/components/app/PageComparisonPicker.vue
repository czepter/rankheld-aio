<script setup lang="ts">
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { urlPath } from "~~/shared/utils/detail-format";
import {
  classifyStartError,
  startErrorText,
  type StartError,
} from "~/utils/page-comparison-errors";
import {
  buildStartBody,
  customRivals,
  initialSelection,
  isSelected,
  startDisabledReason,
  toggleRival,
  validateCustomUrl,
  type PickerInitial,
  type PickerSelection,
} from "~/utils/page-comparison-picker";
import type {
  ComparisonCandidatesDto,
  PageComparisonListItemDto,
} from "~~/shared/types/page-comparison";
import { sameUrl } from "~~/shared/utils/page-comparison-url";

/* The two choices of a comparison: which of your pages, and up to two rivals
   from the SERP or by address. Starting it is the parent's next step. */
const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  trackedId: string;
  initial?: PickerInitial;
}>();
const emit = defineEmits<{
  started: [item: PageComparisonListItemDto];
  /** An analysis is already running: go and look at it (`null`: id unknown). */
  running: [id: string | null];
}>();

const { t } = useI18n();
useReturnFocus(open);

const base = `/api/projects/${encodeURIComponent(props.projectId)}`;
const listUrl = `${base}/tracked-keywords/${encodeURIComponent(props.trackedId)}/page-comparisons`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const candidates = ref<ComparisonCandidatesDto | null>(null);
const loadState = ref<"loading" | "ready" | "failed">("loading");
const selection = ref<PickerSelection>({ ownUrl: null, rivalUrls: [] });
const pending = ref(false);
const startError = ref<StartError | null>(null);

const customOpen = ref(false);
const customInput = ref("");
const customError = ref<"invalid" | "duplicate" | null>(null);

const pageOptions = ref<{ id: string; url: string }[]>([]);
const chosenOther = ref<string | null>(null);

const maxRivals = computed(() => candidates.value?.maxRivals ?? 2);
const ownOptions = computed(() => candidates.value?.own.options ?? []);

/* Nothing ranks: the list shows what exists, and a select offers any page. */
const ownMissing = computed(
  () =>
    candidates.value !== null &&
    ownOptions.value.every((option) => option.rank === null),
);
/* The page of an earlier analysis, when it is not one of the options. */
const earlierOwn = computed(() => {
  const url = props.initial?.ownUrl;
  return url && !ownOptions.value.some((option) => sameUrl(option.url, url))
    ? url
    : null;
});

type OwnRow = {
  url: string;
  rank: number | null;
  title: string | null;
  chip: string | null;
};
const ownRows = computed<OwnRow[]>(() => [
  ...ownOptions.value.map((option) => ({
    url: option.url,
    rank: option.rank,
    title: option.title,
    chip: option.isTarget
      ? t(
          option.rank === null
            ? "pageComparison.picker.targetNotRanking"
            : "pageComparison.picker.target",
        )
      : null,
  })),
  ...(earlierOwn.value
    ? [{ url: earlierOwn.value, rank: null, title: null, chip: null }]
    : []),
]);

const serpRows = computed(
  () => candidates.value?.serp.filter((row) => !row.own) ?? [],
);
const extraRivals = computed(() =>
  candidates.value
    ? customRivals(candidates.value, selection.value)
    : ([] as string[]),
);
const full = computed(
  () => selection.value.rivalUrls.length >= maxRivals.value,
);

const withoutScheme = (url: string) => url.replace(/^https?:\/\//, "");

async function loadCandidates() {
  loadState.value = "loading";
  try {
    const data = await $fetch<ComparisonCandidatesDto>(
      `${listUrl}/candidates`,
      { headers },
    );
    candidates.value = data;
    if (data.running) {
      emit("running", data.running.id);
      open.value = false;
      return;
    }
    selection.value = initialSelection(data, props.initial);
    loadState.value = "ready";
  } catch {
    loadState.value = "failed";
  }
}

async function loadPages() {
  if (pageOptions.value.length > 0) return;
  try {
    const data = await $fetch<{ pages: { id: string; url: string }[] }>(
      `${base}/pages/options`,
      { headers },
    );
    pageOptions.value = data.pages;
  } catch {
    pageOptions.value = [];
  }
}

watch(
  open,
  (value) => {
    if (!value) return;
    startError.value = null;
    customOpen.value = false;
    customInput.value = "";
    customError.value = null;
    chosenOther.value = null;
    void loadCandidates();
  },
  { immediate: true },
);
watch(ownMissing, (missing) => {
  if (missing) void loadPages();
});

const reason = computed(() =>
  candidates.value
    ? startDisabledReason({
        selection: selection.value,
        candidates: candidates.value,
        pending: pending.value,
      })
    : "pending",
);
/* Known when the sheet opens, so the button is never disabled without a word. */
const knownError = computed(() => {
  if (reason.value === "dailyCap") return startErrorText({ kind: "dailyCap" });
  if (reason.value === "queueBusy") {
    return startErrorText({ kind: "queueBusy", retryAfterSeconds: null });
  }
  return null;
});
const shownError = computed(() => {
  if (startError.value) return startErrorText(startError.value);
  return knownError.value;
});
const ownError = computed(() =>
  startError.value &&
  "field" in startError.value &&
  startError.value.field === "ownUrl"
    ? shownError.value
    : null,
);
const footerError = computed(() => (ownError.value ? null : shownError.value));

function pickOwn(url: string) {
  selection.value = { ...selection.value, ownUrl: url };
  startError.value = null;
}
function pickOther(url: unknown) {
  chosenOther.value = String(url);
  pickOwn(chosenOther.value);
}
function toggle(url: string) {
  selection.value = toggleRival(selection.value, url, maxRivals.value);
  startError.value = null;
}
function addCustom() {
  const input = customInput.value.trim();
  if (input === "") {
    customError.value = null;
    return;
  }
  const result = validateCustomUrl(input, selection.value, maxRivals.value);
  if (!result.ok) {
    customError.value = result.error === "full" ? null : result.error;
    return;
  }
  customError.value = null;
  selection.value = toggleRival(selection.value, result.url, maxRivals.value);
  customInput.value = "";
  customOpen.value = false;
}

async function start() {
  const body = buildStartBody(selection.value);
  if (!body || reason.value !== null) return;
  pending.value = true;
  startError.value = null;
  try {
    const item = await $fetch<PageComparisonListItemDto>(listUrl, {
      method: "POST",
      body,
      headers,
    });
    emit("started", item);
    open.value = false;
  } catch (error) {
    const failure = classifyStartError(error);
    if (failure.kind === "running") {
      emit("running", failure.comparisonId);
      open.value = false;
    } else {
      startError.value = failure;
    }
  } finally {
    pending.value = false;
  }
}

const dot = (checked: boolean) =>
  checked ? "border-blue bg-blue" : "border-line bg-card";
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      :close-label="t('pageComparison.picker.close')"
      :aria-describedby="undefined"
      class="w-full max-w-full gap-0 overflow-y-auto border-line bg-overlay px-5 pt-[26px] pb-0 text-fg sm:max-w-[480px] sm:px-7"
    >
      <SheetTitle class="mb-6 pr-8 font-serif text-2xl font-normal text-fg">
        {{ t("pageComparison.picker.title") }}
      </SheetTitle>

      <div v-if="loadState === 'loading'" role="status" class="space-y-4">
        <span class="sr-only">{{ t("detail.common.loading") }}</span>
        <span
          v-for="index in 3"
          :key="index"
          class="block h-12 animate-pulse rounded bg-raised"
          aria-hidden="true"
        />
      </div>
      <AppDetailState
        v-else-if="loadState === 'failed'"
        kind="error"
        compact
        @retry="loadCandidates"
      />

      <template v-else-if="candidates">
        <section>
          <h3 class="mb-2 text-[13px] text-fg-2">
            {{ t("pageComparison.picker.own") }}
          </h3>
          <div
            role="radiogroup"
            :aria-label="t('pageComparison.picker.own')"
            class="border-t border-line-soft"
          >
            <button
              v-for="row in ownRows"
              :key="row.url"
              type="button"
              role="radio"
              :aria-checked="
                selection.ownUrl !== null && sameUrl(selection.ownUrl, row.url)
              "
              class="flex w-full cursor-pointer items-start gap-3 border-b border-line-soft py-3 text-left"
              @click="pickOwn(row.url)"
            >
              <span
                class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border"
                :class="
                  dot(
                    selection.ownUrl !== null &&
                      sameUrl(selection.ownUrl, row.url),
                  )
                "
                aria-hidden="true"
              >
                <span class="size-1.5 rounded-full bg-card" />
              </span>
              <span class="w-6 shrink-0 text-right text-[13px] text-fg-2">
                {{ row.rank ?? "–" }}
              </span>
              <span class="min-w-0 flex-1">
                <span class="block text-sm break-words text-fg">
                  {{ row.title ?? urlPath(row.url) }}
                </span>
                <span
                  v-if="row.title !== null"
                  class="block font-mono text-[12.5px] break-all text-fg-2"
                >
                  {{ withoutScheme(row.url) }}
                </span>
                <RhChip v-if="row.chip" class="mt-1.5">{{ row.chip }}</RhChip>
              </span>
            </button>
            <div
              v-if="ownMissing"
              class="flex items-center gap-3 border-b border-line-soft py-3"
            >
              <span
                class="flex size-4 shrink-0 items-center justify-center rounded-full border"
                :class="
                  dot(chosenOther !== null && selection.ownUrl === chosenOther)
                "
                aria-hidden="true"
              >
                <span class="size-1.5 rounded-full bg-card" />
              </span>
              <Select
                :model-value="chosenOther ?? ''"
                @update:model-value="pickOther"
              >
                <SelectTrigger
                  :aria-label="t('pageComparison.otherPage')"
                  class="h-9 min-w-0 flex-1 text-sm"
                >
                  <SelectValue :placeholder="t('pageComparison.otherPage')" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="option in pageOptions"
                    :key="option.id"
                    :value="option.url"
                    class="text-sm"
                  >
                    {{ urlPath(option.url) }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <p v-if="ownError" role="alert" class="mt-2 text-sm text-red">
            {{ t(ownError.key, ownError.params ?? {}) }}
          </p>
        </section>

        <section class="mt-6">
          <h3 class="mb-2 text-[13px] text-fg-2">
            {{ t("pageComparison.picker.serp") }}
          </h3>
          <ul class="border-t border-line-soft">
            <li
              v-for="row in serpRows"
              :key="row.url"
              class="border-b border-line-soft"
            >
              <label
                class="flex items-start gap-3 py-3"
                :class="
                  !isSelected(selection, row.url) && full
                    ? 'cursor-default text-fg-3'
                    : 'cursor-pointer'
                "
              >
                <input
                  type="checkbox"
                  class="mt-0.5 size-4 shrink-0 accent-blue"
                  :checked="isSelected(selection, row.url)"
                  :disabled="!isSelected(selection, row.url) && full"
                  @change="toggle(row.url)"
                />
                <span class="w-6 shrink-0 text-right text-[13px] text-fg-2">
                  {{ row.rank }}
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block text-sm break-words">{{ row.title }}</span>
                  <span
                    class="block font-mono text-[12.5px] break-all text-fg-2"
                  >
                    {{ withoutScheme(row.url) }}
                  </span>
                  <span
                    v-if="row.tracked || row.directory || row.aggregator"
                    class="mt-1.5 flex flex-wrap gap-1.5"
                  >
                    <RhChip v-if="row.tracked">
                      {{ t("pageComparison.picker.competitor") }}
                    </RhChip>
                    <RhChip v-if="row.directory || row.aggregator">
                      {{ t("pageComparison.picker.directory") }}
                    </RhChip>
                  </span>
                </span>
              </label>
            </li>
            <li
              v-for="url in extraRivals"
              :key="url"
              class="flex items-center gap-3 border-b border-line-soft py-3"
            >
              <input
                type="checkbox"
                class="size-4 shrink-0 accent-blue"
                checked
                :aria-label="withoutScheme(url)"
                @change="toggle(url)"
              />
              <span
                class="min-w-0 flex-1 font-mono text-[12.5px] break-all text-fg"
              >
                {{ withoutScheme(url) }}
              </span>
              <button
                type="button"
                class="cursor-pointer text-fg-2 hover:text-fg"
                :aria-label="t('pageComparison.picker.remove')"
                @click="toggle(url)"
              >
                <Icon name="lucide:x" class="size-4" aria-hidden="true" />
              </button>
            </li>
          </ul>

          <form class="mt-3 pl-7" @submit.prevent="addCustom">
            <button
              v-if="!customOpen"
              type="button"
              class="rh-link cursor-pointer text-sm disabled:cursor-default disabled:opacity-50"
              :disabled="full"
              @click="customOpen = true"
            >
              {{ t("pageComparison.picker.addAddress") }}
            </button>
            <template v-else>
              <Input
                :model-value="customInput"
                type="url"
                :aria-label="t('pageComparison.picker.addAddress')"
                :aria-invalid="customError !== null"
                @update:model-value="customInput = String($event)"
                @blur="addCustom"
              />
              <p
                v-if="customError"
                role="alert"
                class="mt-1.5 text-sm text-red"
              >
                {{ t(`pageComparison.pickerErrors.${customError}`) }}
              </p>
            </template>
          </form>
        </section>

        <div
          class="sticky bottom-0 mt-auto -mx-5 border-t border-line-soft bg-overlay px-5 py-4 sm:-mx-7 sm:px-7"
        >
          <p
            v-if="footerError"
            role="alert"
            class="mb-3 text-sm break-words text-red"
          >
            {{ t(footerError.key, footerError.params ?? {}) }}
          </p>
          <div class="flex items-center justify-between gap-3">
            <p class="text-sm text-fg-2">
              {{
                t("pageComparison.picker.selected", {
                  n: selection.rivalUrls.length,
                })
              }}
            </p>
            <RhButton :disabled="reason !== null" @click="start">
              {{ t("pageComparison.picker.start") }}
            </RhButton>
          </div>
        </div>
      </template>
    </SheetContent>
  </Sheet>
</template>
