<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

import {
  useAddKeywordsPaid,
  type AddKeywordsBody,
} from "~/composables/useAddKeywordsPaid";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { SYSTEM_TRACKING_DEFAULTS } from "~/utils/account-tracking";

const props = defineProps<{
  projectId: string;
  /** Opens the dialog when it appears or turns true. Tracks nothing. */
  defaultOpen?: boolean;
  /** Prefills the list when the dialog opens. */
  initialKeywords?: string[];
  triggerLabel?: string;
  triggerVariant?: "default" | "secondary";
  /** For a caller with its own button: open it with `default-open`. */
  hideTrigger?: boolean;
  /** The market of a search; without it the project's default. */
  initialLocationCode?: number;
  initialLanguageCode?: string;
}>();
const emit = defineEmits<{ tracked: []; defaultOpened: [] }>();

const { t } = useI18n();
const { $toast } = useNuxtApp();

const open = ref(false);
const keywordsInput = ref("");
// Null until the user picks: an unset value is left out of the request, so the
// server resolves it (account default, then system default).
const device = ref<SerpKeywordDevice | null>(null);
const fetchFrequency = ref<SerpFetchFrequency | null>(null);
watch(open, (isOpen) => {
  if (isOpen && props.initialKeywords?.length) {
    keywordsInput.value = props.initialKeywords.join("\n");
  }
  if (isOpen && props.initialLocationCode && props.initialLanguageCode) {
    locationCode.value = props.initialLocationCode;
    languageCode.value = props.initialLanguageCode;
  }
});
const errorMessage = ref<string | null>(null);

/* Registered before the await below. */
function openByDefault() {
  if (!props.defaultOpen) return;
  open.value = true;
  emit("defaultOpened");
}
onMounted(openByDefault);
watch(() => props.defaultOpen, openByDefault);
const locationCode = ref<number | null>(null);
const languageCode = ref<string | null>(null);

// What the selects show while nothing is picked: what the server will use.
const { data: accountTracking } = useAccountTracking();
const shownDevice = computed(
  () =>
    device.value ??
    accountTracking.value?.defaults.device ??
    SYSTEM_TRACKING_DEFAULTS.device,
);
const shownFrequency = computed(
  () =>
    fetchFrequency.value ??
    accountTracking.value?.defaults.fetchFrequency ??
    SYSTEM_TRACKING_DEFAULTS.fetchFrequency,
);
const serpDefaultsHeaders = import.meta.server
  ? useRequestHeaders(["cookie"])
  : undefined;
const { data: serpDefaults } = await useAsyncData(
  `serp-defaults:${props.projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(`/api/projects/${encodeURIComponent(props.projectId)}/serp-defaults`, {
      headers: serpDefaultsHeaders,
    }),
);
watch(
  serpDefaults,
  (defaults) => {
    if (!defaults) return;
    locationCode.value = defaults.defaultSerpLocationCode;
    languageCode.value = defaults.defaultSerpLanguageCode;
  },
  { immediate: true },
);

const parsedKeywords = computed(() =>
  keywordsInput.value
    .split(/[\n,]/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0),
);

// Same cap as POST tracked-keywords, which keeps only the first 500. The
// estimate describes what would actually be created.
const MAX_KEYWORDS_PER_REQUEST = 500;

const addBody = (): AddKeywordsBody => ({
  keywords: parsedKeywords.value.slice(0, MAX_KEYWORDS_PER_REQUEST),
  device: device.value ?? undefined,
  fetchFrequency: fetchFrequency.value ?? undefined,
  locationCode: locationCode.value ?? undefined,
  languageCode: languageCode.value ?? undefined,
});

const add = useAddKeywordsPaid({
  projectId: props.projectId,
  input: addBody,
  frequency: () => shownFrequency.value,
  onDone: (result, { free }) => {
    if (free && result.created > 0) {
      $toast.success(
        t("cost.add.free", { count: result.created }, result.created),
      );
    }
    keywordsInput.value = "";
    open.value = false;
    emit("tracked");
  },
});
const paid = add.paid;

watch(open, (isOpen) => {
  if (!isOpen) paid.cancel();
});

function next() {
  if (parsedKeywords.value.length === 0) {
    errorMessage.value = t("serp.trackDialog.errorEmpty");
    return;
  }
  errorMessage.value = null;
  return paid.open();
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger v-if="!hideTrigger" as-child>
      <Button :variant="triggerVariant">{{
        triggerLabel ?? $t("serp.rankings.addKeyword")
      }}</Button>
    </DialogTrigger>
    <DialogContent class="max-h-[90dvh] max-w-md overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{{ $t("serp.trackDialog.title") }}</DialogTitle>
      </DialogHeader>
      <textarea
        v-model="keywordsInput"
        rows="5"
        :placeholder="$t('serp.trackDialog.keywordPlaceholder')"
        :aria-label="$t('serp.trackDialog.keywordLabel')"
        class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
      />
      <Select
        :model-value="shownDevice"
        @update:model-value="
          (v) => {
            device = v as SerpKeywordDevice;
          }
        "
      >
        <SelectTrigger
          class="w-full"
          :aria-label="$t('serp.trackDialog.deviceLabel')"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="desktop">{{
            $t("serp.device.desktop")
          }}</SelectItem>
          <SelectItem value="mobile">{{ $t("serp.device.mobile") }}</SelectItem>
        </SelectContent>
      </Select>
      <Select
        :model-value="shownFrequency"
        @update:model-value="
          (v) => {
            fetchFrequency = v as SerpFetchFrequency;
          }
        "
      >
        <SelectTrigger
          class="w-full"
          :aria-label="$t('serp.trackDialog.frequencyLabel')"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="tier in SERP_FETCH_FREQUENCIES"
            :key="tier"
            :value="tier"
          >
            {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </SelectItem>
        </SelectContent>
      </Select>
      <AppSerpLocationPicker
        v-model:location-code="locationCode"
        v-model:language-code="languageCode"
      />
      <p v-if="errorMessage" role="alert" class="text-xs text-destructive">
        {{ errorMessage }}
      </p>
      <AppAddKeywordsConfirm :add="add" block-note />
      <DialogFooter v-if="paid.phase === 'closed'">
        <Button variant="outline" @click="open = false">{{
          $t("serp.trackDialog.cancel")
        }}</Button>
        <Button
          :disabled="parsedKeywords.length === 0 || !!paid.blocked"
          @click="next"
        >
          {{ $t("cost.add.next") }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
