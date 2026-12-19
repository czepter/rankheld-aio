<script setup lang="ts">
import { watchDebounced } from "@vueuse/core";
import {
  skippedByReason,
  submitErrorKey,
  submitFailure,
  submitLines,
} from "~/utils/bing-crawl-view";
import { formatBingCount, type BingQuotaAnswer } from "~/utils/bing-section";

/*
 * The URLs to send to Bing, one per line. While the reader types, the
 * server says which of them would go (same host, no repeats) and what is left
 * of today's quota; the button sends exactly those.
 */
const props = defineProps<{
  projectId: string;
  /** Today's quota, when known. */
  quota: BingQuotaAnswer | null;
}>();

/* The request holds 500 URLs at most; lines beyond that are cut here. */
const MAX_URLS = 500;

const emit = defineEmits<{ submitted: [quota: BingQuotaAnswer] }>();

type Preview = {
  accepted: string[];
  skipped: { url: string; reason: string }[];
  skippedCount: number;
  quota: BingQuotaAnswer;
};
type Result = {
  sent: number;
  skipped: { url: string; reason: string }[];
  skippedCount: number;
  quota: BingQuotaAnswer;
};

const { t, locale } = useI18n();
const base = computed(
  () => `/api/projects/${encodeURIComponent(props.projectId)}/bing/submissions`,
);

const text = ref("");
const lines = computed(() => submitLines(text.value));

const preview = ref<Preview | null>(null);
const checking = ref(false);
const previewFailed = ref(false);
let previewRun = 0;

async function check() {
  const run = ++previewRun;
  if (lines.value.length === 0) {
    preview.value = null;
    previewFailed.value = false;
    checking.value = false;
    return;
  }
  checking.value = true;
  previewFailed.value = false;
  try {
    const answer = await $fetch<Preview>(base.value, {
      method: "POST",
      body: { urls: lines.value.slice(0, MAX_URLS), preview: true },
    });
    if (run === previewRun) preview.value = answer;
  } catch {
    if (run === previewRun) {
      preview.value = null;
      previewFailed.value = true;
    }
  } finally {
    if (run === previewRun) checking.value = false;
  }
}

watchDebounced(text, check, { debounce: 600 });

const remaining = computed(
  () => preview.value?.quota.remaining ?? props.quota?.remaining ?? null,
);
const ready = computed(() => preview.value?.accepted.length ?? 0);
const skipped = computed(() => {
  const rows = skippedByReason(preview.value?.skipped ?? []);
  const cut = lines.value.length - MAX_URLS;
  return cut > 0
    ? [
        ...rows,
        {
          reason: "batch_limit" as const,
          i18nKey: "bing.submit.skipped.batchLimit",
          count: cut,
        },
      ]
    : rows;
});
const overQuota = computed(
  () => remaining.value !== null && ready.value > remaining.value,
);
const canSubmit = computed(
  () => (preview.value?.quota ?? props.quota)?.canSubmit !== false,
);

const sending = ref(false);
const failure = ref("");
const done = ref("");

async function send() {
  sending.value = true;
  failure.value = "";
  done.value = "";
  try {
    const answer = await $fetch<Result>(base.value, {
      method: "POST",
      body: { urls: lines.value.slice(0, MAX_URLS) },
    });
    text.value = "";
    preview.value = null;
    done.value = t("bing.submit.sent", {
      count: formatBingCount(answer.sent, locale.value),
    });
    emit("submitted", answer.quota);
  } catch (error) {
    const { status, code } = submitFailure(error);
    failure.value = t(submitErrorKey(status, code));
  } finally {
    sending.value = false;
  }
}

const disabled = computed(
  () =>
    sending.value ||
    checking.value ||
    ready.value === 0 ||
    overQuota.value ||
    !canSubmit.value,
);
</script>

<template>
  <RhCard data-bing-submit-form>
    <label for="bing-submit-urls" class="text-[15px] font-medium text-fg">
      {{ $t("bing.submit.form") }}
    </label>
    <span id="bing-submit-urls-hint" class="sr-only">
      {{ $t("bing.submit.formLabel") }}
    </span>
    <textarea
      id="bing-submit-urls"
      v-model="text"
      rows="6"
      spellcheck="false"
      aria-describedby="bing-submit-urls-hint"
      class="mt-3 w-full rounded-md border border-line bg-field px-3 py-2 font-mono text-[13px] text-fg focus-visible:outline-2 focus-visible:outline-ring"
    />

    <div class="mt-4 min-h-[22px] text-sm" aria-live="polite">
      <p v-if="checking" class="text-fg-2">{{ $t("bing.submit.checking") }}</p>
      <p v-else-if="previewFailed" class="text-destructive" role="alert">
        {{ $t("bing.submit.previewFailed") }}
      </p>
      <template v-else-if="preview">
        <p class="font-medium text-fg" data-bing-ready>
          {{
            $t("bing.submit.ready", {
              count: formatBingCount(ready, locale),
            })
          }}
        </p>
        <p
          v-for="row in skipped"
          :key="row.reason"
          class="mt-1 border-t border-line pt-1 text-fg-2"
        >
          {{ $t(row.i18nKey, { count: row.count, max: MAX_URLS }) }}
        </p>
      </template>
    </div>

    <p v-if="overQuota" class="mt-2 text-sm text-amber" role="alert">
      {{ $t("bing.submit.errors.quotaExceeded") }}
    </p>
    <p v-if="!canSubmit" class="mt-2 text-sm text-amber" role="alert">
      {{ $t("bing.submit.errors.noWrite") }}
    </p>
    <p v-if="failure" class="mt-2 text-sm text-destructive" role="alert">
      {{ failure }}
    </p>
    <p v-if="done" class="mt-2 text-sm text-green" role="status">
      {{ done }}
    </p>

    <div class="mt-4">
      <RhButton :disabled="disabled" @click="send">
        {{ sending ? $t("bing.submit.sending") : $t("bing.submit.send") }}
      </RhButton>
    </div>
  </RhCard>
</template>
