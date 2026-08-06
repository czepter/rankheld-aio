<script setup lang="ts">
import type { CreateTrackedKeywordsResponse } from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ tracked: [] }>();

const { t } = useI18n();

const open = ref(false);
const keywordsInput = ref("");
const device = ref<SerpKeywordDevice>("desktop");
const fetchFrequency = ref<SerpFetchFrequency>("medium");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);
const locationCode = ref<number | null>(null);
const languageCode = ref<string | null>(null);

const { data: serpDefaults } = await useAsyncData(
  `serp-defaults:${props.projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(`/api/projects/${encodeURIComponent(props.projectId)}/serp-defaults`),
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

async function submit() {
  if (parsedKeywords.value.length === 0) {
    errorMessage.value = t("serp.trackDialog.errorEmpty");
    return;
  }
  submitting.value = true;
  errorMessage.value = null;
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
  } catch {
    errorMessage.value = t("serp.trackDialog.errorSubmit");
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child>
      <Button>{{ $t("serp.rankings.addKeyword") }}</Button>
    </DialogTrigger>
    <DialogContent class="max-w-sm">
      <DialogHeader>
        <DialogTitle>{{ $t("serp.trackDialog.title") }}</DialogTitle>
      </DialogHeader>
      <textarea
        v-model="keywordsInput"
        rows="5"
        :placeholder="$t('serp.trackDialog.keywordPlaceholder')"
        class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
      />
      <Select
        :model-value="device"
        @update:model-value="(v) => (device = v as SerpKeywordDevice)"
      >
        <SelectTrigger class="w-full">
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
        @update:model-value="(v) => (fetchFrequency = v as SerpFetchFrequency)"
      >
        <SelectTrigger class="w-full">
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
      <p v-if="errorMessage" class="text-xs text-destructive">
        {{ errorMessage }}
      </p>
      <DialogFooter>
        <Button variant="outline" @click="open = false">{{
          $t("serp.trackDialog.cancel")
        }}</Button>
        <Button :disabled="submitting" @click="submit">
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
