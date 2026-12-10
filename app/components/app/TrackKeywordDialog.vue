<script setup lang="ts">
import type { CreateTrackedKeywordsResponse } from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import type { BudgetExceeded } from "~/utils/account-tracking";
import {
  formatUsdEstimate,
  type AddCostEstimate,
} from "~~/shared/utils/serp-cost-estimate";

const props = defineProps<{
  projectId: string;
  /** Opens the dialog when it appears or turns true. Tracks nothing. */
  defaultOpen?: boolean;
  /** Prefills the list when the dialog opens. */
  initialKeywords?: string[];
  triggerLabel?: string;
  triggerVariant?: "default" | "secondary";
}>();
const emit = defineEmits<{ tracked: []; defaultOpened: [] }>();

const { t, locale } = useI18n();

const open = ref(false);
const keywordsInput = ref("");
const device = ref<SerpKeywordDevice>("desktop");
const fetchFrequency = ref<SerpFetchFrequency>("medium");
const submitting = ref(false);
watch(open, (isOpen) => {
  if (isOpen && props.initialKeywords?.length) {
    keywordsInput.value = props.initialKeywords.join("\n");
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

// Device and cadence start at the account's defaults until the user picks one.
const deviceChosen = ref(false);
const frequencyChosen = ref(false);
const { data: accountTracking } = useAccountTracking();
watch(
  accountTracking,
  (settings) => {
    if (!settings) return;
    if (!deviceChosen.value && settings.defaults.device) {
      device.value = settings.defaults.device;
    }
    if (!frequencyChosen.value && settings.defaults.fetchFrequency) {
      fetchFrequency.value = settings.defaults.fetchFrequency;
    }
  },
  { immediate: true },
);
const budgetBlock = ref<BudgetExceeded | null>(null);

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

const estimateBody = computed(() =>
  open.value && parsedKeywords.value.length > 0
    ? {
        action: "add",
        keywords: parsedKeywords.value.slice(0, MAX_KEYWORDS_PER_REQUEST),
        device: device.value,
        fetchFrequency: fetchFrequency.value,
        locationCode: locationCode.value ?? undefined,
        languageCode: languageCode.value ?? undefined,
      }
    : null,
);
// Advisory only: a failed estimate shows a hint and never blocks submit().
const {
  estimate,
  failed: estimateFailed,
  pending: estimatePending,
} = useSerpCostEstimate<AddCostEstimate>(props.projectId, estimateBody);

function usd(value: number) {
  return formatUsdEstimate(value, locale.value);
}

async function submit() {
  if (parsedKeywords.value.length === 0) {
    errorMessage.value = t("serp.trackDialog.errorEmpty");
    return;
  }
  if (estimate.value?.budget?.exceeds) return;
  submitting.value = true;
  errorMessage.value = null;
  budgetBlock.value = null;
  try {
    await $fetch<CreateTrackedKeywordsResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/tracked-keywords`,
      {
        method: "POST",
        body: {
          keywords: parsedKeywords.value,
          device: device.value,
          fetchFrequency: fetchFrequency.value,
          locationCode: locationCode.value ?? undefined,
          languageCode: languageCode.value ?? undefined,
        },
      },
    );
    keywordsInput.value = "";
    open.value = false;
    emit("tracked");
  } catch (error) {
    const exceeded = budgetExceededFromError(error);
    if (exceeded) budgetBlock.value = exceeded;
    else errorMessage.value = t("serp.trackDialog.errorSubmit");
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child>
      <Button :variant="triggerVariant">{{
        triggerLabel ?? $t("serp.rankings.addKeyword")
      }}</Button>
    </DialogTrigger>
    <DialogContent class="max-w-sm">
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
        :model-value="device"
        @update:model-value="
          (v) => {
            device = v as SerpKeywordDevice;
            deviceChosen = true;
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
        :model-value="fetchFrequency"
        @update:model-value="
          (v) => {
            fetchFrequency = v as SerpFetchFrequency;
            frequencyChosen = true;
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
      <div
        v-if="estimateBody"
        class="space-y-1 rounded-sm border border-border bg-secondary/40 px-3 py-2 text-xs"
        :aria-busy="estimatePending"
        role="status"
      >
        <p v-if="estimateFailed" class="text-muted-foreground">
          {{ $t("costEstimate.unavailable") }}
        </p>
        <template v-else-if="estimate">
          <p v-if="estimate.alreadyTracked > 0">
            {{
              $t("costEstimate.alreadyTracked", {
                new: estimate.newKeywords,
                tracked: estimate.alreadyTracked,
              })
            }}
          </p>
          <template v-if="estimate.newKeywords > 0">
            <p class="font-medium">
              {{
                $t("costEstimate.oneTime", {
                  worst: usd(estimate.oneTime.worstCaseUsd),
                  typical: usd(estimate.oneTime.typicalUsd),
                })
              }}
            </p>
            <p>
              {{
                $t("costEstimate.monthly", {
                  worst: usd(estimate.monthly.worstCaseUsd),
                  typical: usd(estimate.monthly.typicalUsd),
                })
              }}
            </p>
            <p
              v-if="estimate.operatorKeywords > 0"
              class="text-muted-foreground"
            >
              {{
                $t(
                  "costEstimate.operatorNote",
                  { count: estimate.operatorKeywords },
                  estimate.operatorKeywords,
                )
              }}
            </p>
          </template>
        </template>
      </div>
      <AppBudgetExceededNotice
        v-if="estimate?.budget?.exceeds"
        :limit-usd="estimate.budget.limitUsd"
        :forecast-after-usd="estimate.budget.forecastAfterUsd"
      />
      <AppBudgetExceededNotice
        v-else-if="budgetBlock"
        :limit-usd="budgetBlock.limitUsd"
        :forecast-after-usd="budgetBlock.forecastAfterUsd"
      />
      <p v-if="errorMessage" role="alert" class="text-xs text-destructive">
        {{ errorMessage }}
      </p>
      <DialogFooter>
        <Button variant="outline" @click="open = false">{{
          $t("serp.trackDialog.cancel")
        }}</Button>
        <Button
          :disabled="submitting || estimate?.budget?.exceeds === true"
          @click="submit"
        >
          {{
            submitting
              ? $t("serp.trackDialog.submitting")
              : $t("serp.trackDialog.submit")
          }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
