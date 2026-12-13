<script setup lang="ts">
/*
 * "Keywords hinzufügen" in three steps: lines or a CSV file, the check before
 * anything is written, and what happened.
 */
import { computed, nextTick, ref, watch } from "vue";

import AppPaidActionConfirm from "~/components/app/PaidActionConfirm.vue";
import { usePaidAction, type PaidAction } from "~/composables/usePaidAction";
import type {
  ImportPreview,
  ImportResult,
  ImportRow,
  KeywordTagUsageDto,
  RefreshRunDto,
} from "~~/shared/types/saved-keywords";
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
} from "~~/shared/utils/saved-keywords";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  projectId: string;
  locationCode: number | null;
  languageCode: string | null;
  tags: KeywordTagUsageDto[];
  /** The running metric refresh, for the progress of the last step. */
  run?: RefreshRunDto | null;
}>();
const emit = defineEmits<{ imported: [result: ImportResult] }>();

const { t, locale } = useI18n();
const money = useMoney();
const base = `/api/projects/${encodeURIComponent(props.projectId)}/saved-keywords/import`;

const NO_TAG = "__none__";
const NEW_TAG = "__new__";

const step = ref<"input" | "check" | "done">("input");
const text = ref("");
const fileName = ref<string | null>(null);
const location = ref<number | null>(props.locationCode);
const language = ref<string | null>(props.languageCode);
const tagChoice = ref(NO_TAG);
const newTag = ref("");
const fetchMetrics = ref(true);
const preview = ref<ImportPreview | null>(null);
const result = ref<ImportResult | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const showSkipped = ref(false);

watch(open, (isOpen) => {
  if (!isOpen) return;
  step.value = "input";
  text.value = "";
  fileName.value = null;
  location.value = props.locationCode;
  language.value = props.languageCode;
  tagChoice.value = NO_TAG;
  newTag.value = "";
  preview.value = null;
  result.value = null;
  error.value = null;
  showSkipped.value = false;
});

const tag = computed<number | string | undefined>(() => {
  if (tagChoice.value === NO_TAG) return undefined;
  if (tagChoice.value === NEW_TAG) return newTag.value.trim() || undefined;
  return Number(tagChoice.value);
});

const body = () => ({
  text: text.value,
  format: fileName.value ? ("csv" as const) : ("lines" as const),
  ...(location.value === null ? {} : { locationCode: location.value }),
  ...(language.value === null ? {} : { languageCode: language.value }),
  ...(tag.value === undefined ? {} : { tag: tag.value }),
});

const errorText = (failure: unknown) => {
  const code = (failure as { data?: { data?: { code?: string } } }).data?.data
    ?.code;
  if (code === "too_many_rows") return t("research.saved.import.tooManyRows");
  if (code === "import_too_large") return t("research.saved.import.tooLarge");
  return t("research.saved.import.failed");
};

const fetchPreview = () =>
  $fetch<ImportPreview>(`${base}/preview`, { method: "POST", body: body() });

/* Only the newest preview may set the state. */
let latest = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/* The price next to the checkbox follows the input; the preview is free. */
watch(
  () => (open.value ? JSON.stringify(body()) : ""),
  () => {
    clearTimeout(timer);
    latest += 1;
    preview.value = null;
    error.value = null;
    if (!open.value || !text.value.trim()) return;
    const ticket = latest;
    timer = setTimeout(async () => {
      try {
        const answer = await fetchPreview();
        if (ticket === latest) preview.value = answer;
      } catch (failure) {
        if (ticket === latest) error.value = errorText(failure);
      }
    }, 500);
  },
);

const paid = usePaidAction({
  projectId: props.projectId,
  input: body,
  estimate: async () => {
    const answer = await fetchPreview();
    preview.value = answer;
    return answer.estimate;
  },
  run: (input, consent) =>
    $fetch<ImportResult>(base, {
      method: "POST",
      body: {
        ...input,
        fetchMetrics: true,
        ...(consent.maxCostUsd === undefined
          ? {}
          : { maxCostUsd: consent.maxCostUsd }),
      },
    }),
  onDone: done,
});

function done(answer: ImportResult) {
  result.value = answer;
  step.value = "done";
  emit("imported", answer);
}

/** Whether the import buys anything, and so goes through the cost bar. */
const paidImport = computed(() => {
  const shown = preview.value;
  if (!fetchMetrics.value || !shown || shown.counts.new === 0) return false;
  const { maxUsd, units } = shown.estimate;
  return maxUsd === null ? units > 0 : maxUsd > 0;
});
const importable = computed(() => {
  const counts = preview.value?.counts;
  if (!counts) return false;
  return counts.new > 0 || (tag.value !== undefined && counts.existing > 0);
});

async function check() {
  clearTimeout(timer);
  busy.value = true;
  error.value = null;
  try {
    const ticket = ++latest;
    const answer = await fetchPreview();
    if (ticket !== latest) return;
    preview.value = answer;
    step.value = "check";
    await nextTick();
    if (paidImport.value) await paid.open();
  } catch (failure) {
    error.value = errorText(failure);
  } finally {
    busy.value = false;
  }
}

async function importPlain() {
  busy.value = true;
  error.value = null;
  try {
    done(
      await $fetch<ImportResult>(base, {
        method: "POST",
        body: { ...body(), fetchMetrics: false },
      }),
    );
  } catch (failure) {
    error.value = errorText(failure);
  } finally {
    busy.value = false;
  }
}

function back() {
  paid.cancel();
  step.value = "input";
}

/* The bar's "Zurück" leads back to the input. */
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
  cancel: back,
}));

async function readFile(file: File | undefined) {
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) {
    error.value = t("research.saved.import.tooLarge");
    return;
  }
  text.value = await file.text();
  fileName.value = file.name;
}
function removeFile() {
  text.value = "";
  fileName.value = null;
}

const count = (value: number) =>
  new Intl.NumberFormat(locale.value).format(value);

const rowText = (row: ImportRow) => {
  if (row.status === "existing") {
    return preview.value?.tag
      ? t("research.saved.import.existingTagged")
      : t("research.saved.import.existing");
  }
  return t(`research.saved.import.status.${row.status}`);
};

const chips = computed(() => {
  const counts = preview.value?.counts;
  if (!counts) return [];
  return (["new", "existing", "duplicate", "invalid", "over_limit"] as const)
    .filter((key) => key === "new" || counts[key] > 0)
    .map((key) => ({
      key,
      value: count(counts[key]),
      label: t(`research.saved.import.count.${key}`),
    }));
});
const moreNew = computed(() =>
  preview.value ? preview.value.counts.new - preview.value.newSample.length : 0,
);
const priceLine = computed(() => {
  const estimate = preview.value?.estimate;
  if (!estimate || !preview.value?.counts.new) return null;
  return estimate.maxUsd === null
    ? money.units(estimate.units)
    : t("research.saved.import.price", {
        expected: money.usd(estimate.expectedUsd),
        max: money.usdMax(estimate.maxUsd),
      });
});
const expectedLine = computed(() => {
  const estimate = preview.value?.estimate;
  if (!estimate) return undefined;
  return estimate.expectedUsd === null
    ? (money.units(estimate.units) ?? undefined)
    : t("research.saved.import.expected", {
        amount: money.usd(estimate.expectedUsd),
      });
});

const skipped = computed(
  () => result.value?.rows.filter((row) => row.status !== "existing") ?? [],
);
const progress = computed(() => ({
  done: count(props.run?.done ?? 0),
  total: count(props.run?.total ?? result.value?.counts.new ?? 0),
}));
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[90vh] max-w-lg overflow-y-auto">
      <DialogHeader>
        <DialogTitle class="font-serif text-[21px] font-normal">{{
          $t("research.saved.add")
        }}</DialogTitle>
        <DialogDescription :class="step === 'done' ? '' : 'sr-only'">{{
          step === "done"
            ? $t("research.saved.import.done")
            : $t("research.saved.add")
        }}</DialogDescription>
      </DialogHeader>

      <template v-if="step === 'input'">
        <div>
          <div class="mb-1.5 flex justify-between gap-2 text-[13px]">
            <label for="import-keywords" class="font-medium text-fg-2">{{
              $t("research.keywords.track.keywords")
            }}</label>
            <span class="text-fg-3">{{
              $t("research.saved.import.limits", {
                rows: count(MAX_IMPORT_ROWS),
              })
            }}</span>
          </div>
          <textarea
            id="import-keywords"
            :value="text"
            rows="5"
            :readonly="fileName !== null"
            class="w-full rounded-md border border-line bg-field px-3 py-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring"
            @input="text = ($event.target as HTMLTextAreaElement).value"
          />
        </div>
        <label
          class="flex cursor-pointer flex-col items-center gap-1 rounded-md border border-dashed border-line px-4 py-5 text-center text-sm text-fg-2 focus-within:outline-2 focus-within:outline-ring"
          @dragover.prevent
          @drop.prevent="readFile(($event as DragEvent).dataTransfer?.files[0])"
        >
          <span>{{ fileName ?? $t("research.saved.import.drop") }}</span>
          <span class="text-[12.5px] text-fg-3">{{
            $t("research.saved.import.firstColumn")
          }}</span>
          <input
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            class="sr-only"
            @change="
              readFile(($event.target as HTMLInputElement).files?.[0]);
              ($event.target as HTMLInputElement).value = '';
            "
          />
        </label>
        <button
          v-if="fileName"
          type="button"
          class="cursor-pointer self-start text-[13px] text-blue-ink underline underline-offset-2"
          @click="removeFile"
        >
          {{ $t("research.saved.import.removeFile") }}
        </button>
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <p class="mb-1.5 text-[13px] font-medium text-fg-2">
              {{ $t("research.keywords.market") }}
            </p>
            <AppMarketSelect
              v-model:location-code="location"
              v-model:language-code="language"
              :label="$t('research.keywords.market')"
            />
          </div>
          <div>
            <p class="mb-1.5 flex justify-between text-[13px]">
              <span class="font-medium text-fg-2">{{
                $t("research.saved.import.tag")
              }}</span>
              <span class="text-fg-3">{{
                $t("research.keywords.form.optional")
              }}</span>
            </p>
            <Select v-model="tagChoice">
              <SelectTrigger
                class="w-full"
                :aria-label="$t('research.saved.import.tag')"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem :value="NO_TAG">{{
                  $t("research.saved.import.noTag")
                }}</SelectItem>
                <SelectItem
                  v-for="entry in tags"
                  :key="entry.id"
                  :value="String(entry.id)"
                >
                  {{ entry.name }}
                </SelectItem>
                <SelectItem :value="NEW_TAG">{{
                  $t("research.keywords.tags.new")
                }}</SelectItem>
              </SelectContent>
            </Select>
            <input
              v-if="tagChoice === NEW_TAG"
              :value="newTag"
              type="text"
              maxlength="64"
              :aria-label="$t('research.keywords.tags.new')"
              :placeholder="$t('research.keywords.tags.new')"
              class="mt-2 h-9 w-full rounded-md border border-line bg-field px-3 text-sm text-fg"
              @input="newTag = ($event.target as HTMLInputElement).value"
            />
          </div>
        </div>
        <div>
          <label class="flex items-center gap-2 text-[13.5px] text-fg">
            <input
              type="checkbox"
              :checked="fetchMetrics"
              class="size-4 accent-fg"
              @change="
                fetchMetrics = ($event.target as HTMLInputElement).checked
              "
            />
            {{ $t("research.saved.import.fetch") }}
          </label>
          <p
            v-if="fetchMetrics && priceLine"
            class="mt-1 pl-6 text-[12.5px] text-fg-3"
          >
            {{ priceLine }}
          </p>
        </div>
      </template>

      <template v-else-if="step === 'check' && preview">
        <ul class="flex flex-wrap gap-1.5">
          <li v-for="chip in chips" :key="chip.key">
            <RhChip>
              <b class="font-medium text-fg">{{ chip.value }}</b>
              {{ chip.label }}
            </RhChip>
          </li>
        </ul>
        <p
          v-if="preview.tag && preview.counts.existing > 0"
          class="text-[13px] text-fg-3"
        >
          {{
            $t("research.saved.import.tagSentence", { tag: preview.tag.name })
          }}
        </p>
        <ul class="max-h-60 overflow-y-auto text-[13.5px]">
          <li
            v-for="row in preview.rows"
            :key="row.row"
            class="flex justify-between gap-3 border-b border-line-soft py-1.5"
          >
            <span class="min-w-0 truncate text-fg">{{
              row.keyword || $t("research.saved.import.blank")
            }}</span>
            <span class="shrink-0 text-fg-3">{{ rowText(row) }}</span>
          </li>
          <li
            v-for="row in preview.newSample"
            :key="row.row"
            class="flex justify-between gap-3 border-b border-line-soft py-1.5"
            data-new-row
          >
            <span class="min-w-0 truncate text-fg">{{ row.keyword }}</span>
            <span class="shrink-0 text-fg-3">{{
              $t("research.saved.import.count.new")
            }}</span>
          </li>
          <li v-if="moreNew > 0" class="py-1.5 text-fg-3">
            {{ $t("research.saved.import.more", { count: count(moreNew) }) }}
          </li>
        </ul>
        <AppPaidActionConfirm
          v-if="paidImport"
          :action="action"
          layout="row"
          :title="$t('research.saved.import.fetchTitle')"
          :subtitle="expectedLine"
          :verb="$t('research.saved.import.verb')"
          :cancel-text="$t('research.saved.import.back')"
          up-to
        />
      </template>

      <template v-else-if="result">
        <ul class="flex flex-wrap gap-1.5">
          <li>
            <RhChip tone="ok">
              <b class="font-medium">{{ count(result.counts.new) }}</b>
              {{ $t("research.saved.import.imported") }}
            </RhChip>
          </li>
          <li v-if="result.counts.existing">
            <RhChip>
              <b class="font-medium text-fg">{{
                count(result.counts.existing)
              }}</b>
              {{ $t("research.saved.import.updated") }}
            </RhChip>
          </li>
          <li v-if="skipped.length">
            <RhChip>
              <b class="font-medium text-fg">{{ count(skipped.length) }}</b>
              {{ $t("research.saved.import.skipped") }}
            </RhChip>
          </li>
        </ul>
        <div
          v-if="result.refresh"
          class="flex gap-3 rounded-md bg-card-2 px-4 py-3"
          role="status"
        >
          <Icon
            name="lucide:refresh-cw"
            class="mt-0.5 size-4 shrink-0 text-fg-3"
            aria-hidden="true"
          />
          <div>
            <p class="text-sm font-medium text-fg">
              {{ $t("research.saved.import.fetching") }}
            </p>
            <p class="text-[13.5px] text-fg-2">
              {{ $t("research.saved.import.progress", progress) }}
            </p>
          </div>
        </div>
        <p
          v-else-if="result.refreshSkipped === 'refresh_open'"
          class="text-[13.5px] text-fg-2"
          role="status"
        >
          {{ $t("research.saved.import.refreshOpen") }}
        </p>
        <ul v-if="showSkipped" class="max-h-48 overflow-y-auto text-[13.5px]">
          <li
            v-for="row in skipped"
            :key="row.row"
            class="flex justify-between gap-3 border-b border-line-soft py-1.5"
          >
            <span class="min-w-0 truncate text-fg">{{
              row.keyword || $t("research.saved.import.blank")
            }}</span>
            <span class="shrink-0 text-fg-3">{{ rowText(row) }}</span>
          </li>
        </ul>
      </template>

      <p v-if="error" role="alert" class="text-[13px] text-red">{{ error }}</p>

      <div class="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <template v-if="step === 'input'">
          <RhButton :disabled="busy || !text.trim()" data-check @click="check">
            {{ $t("research.saved.import.check") }}
          </RhButton>
          <RhButton variant="secondary" @click="open = false">
            {{ $t("cost.confirm.cancel") }}
          </RhButton>
        </template>
        <template v-else-if="step === 'check' && preview">
          <template v-if="!paidImport">
            <RhButton
              :disabled="busy || !importable"
              data-import
              @click="importPlain"
            >
              {{
                $t(
                  "research.saved.import.submit",
                  { count: count(preview.counts.new) },
                  preview.counts.new,
                )
              }}
            </RhButton>
            <RhButton variant="secondary" @click="back">
              {{ $t("research.saved.import.back") }}
            </RhButton>
          </template>
          <RhButton
            v-else-if="paid.phase === 'closed'"
            variant="secondary"
            @click="back"
          >
            {{ $t("research.saved.import.back") }}
          </RhButton>
        </template>
        <template v-else>
          <RhButton @click="open = false">
            {{ $t("research.saved.import.finish") }}
          </RhButton>
          <button
            v-if="skipped.length"
            type="button"
            class="cursor-pointer text-[13.5px] text-blue-ink underline underline-offset-2"
            :aria-expanded="showSkipped"
            @click="showSkipped = !showSkipped"
          >
            {{ $t("research.saved.import.skippedList") }}
          </button>
        </template>
      </div>
    </DialogContent>
  </Dialog>
</template>
