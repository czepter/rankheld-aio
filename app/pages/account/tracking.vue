<script setup lang="ts">
import type {
  AccountTrackingPatch,
  AccountTrackingSettings,
} from "~~/shared/utils/account-tracking";
import { SERP_FETCH_FREQUENCIES } from "~~/shared/utils/serp-fetch-frequency";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Tracking settings",
});

const { $toast } = useNuxtApp();
const { t } = useI18n();

const { data: settings, refresh } = await useFetch<AccountTrackingSettings>(
  "/api/account/tracking",
  { key: "account-tracking-page" },
);

// Without an account value the system default is shown as selected; only keys
// the user changes are sent, so an untouched default stays "not set".
const initial = ref(effectiveTrackingDefaults(settings.value?.defaults));
const form = reactive({ ...initial.value });

function resetForm() {
  initial.value = effectiveTrackingDefaults(settings.value?.defaults);
  Object.assign(form, initial.value);
}
watch(settings, resetForm);

const locationCode = computed<number | null>({
  get: () => form.locationCode,
  set: (value) => {
    if (value !== null) form.locationCode = value;
  },
});
const languageCode = computed<string | null>({
  get: () => form.languageCode,
  set: (value) => {
    if (value !== null) form.languageCode = value;
  },
});

const deviceOptions = computed(() => [
  { value: "desktop", label: t("serp.device.desktop") },
  { value: "mobile", label: t("serp.device.mobile") },
]);
const frequencyOptions = computed(() =>
  SERP_FETCH_FREQUENCIES.map((tier) => ({
    value: tier,
    label: t(`serp.keywordsPage.frequencyLabels.${tier}`),
  })),
);

const patch = computed(() => trackingDefaultsPatch(initial.value, form));
const dirty = computed(() => Object.keys(patch.value).length > 0);

const clearPatch = computed(() =>
  clearTrackingDefaultsPatch(settings.value?.defaults),
);
const hasStoredDefaults = computed(
  () => Object.keys(clearPatch.value).length > 0,
);

const saving = ref(false);
const errorMessage = ref<string | null>(null);

function save() {
  if (!dirty.value) return;
  return send(patch.value, t("account.tracking.saved"));
}

function resetToSystem() {
  if (!hasStoredDefaults.value) return;
  return send(clearPatch.value, t("account.tracking.resetDone"));
}

async function send(body: AccountTrackingPatch, successMessage: string) {
  if (saving.value) return;
  saving.value = true;
  errorMessage.value = null;
  try {
    await $fetch("/api/account/tracking", { method: "PATCH", body });
    await refresh();
    resetForm();
    await refreshNuxtData(ACCOUNT_TRACKING_KEY);
    $toast.success(successMessage);
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 400) {
      errorMessage.value = t("account.tracking.invalid");
    } else {
      $toast.error(t("account.tracking.saveFailed"));
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppAccountSettingsShell
    :title="$t('account.tracking.heading')"
    :description="$t('account.tracking.description')"
  >
    <form class="space-y-4" @submit.prevent="save">
      <Card>
        <CardContent class="divide-y divide-border py-0">
          <div
            class="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,320px)] sm:items-start"
          >
            <div>
              <p class="text-sm font-medium">
                {{ $t("account.tracking.location") }}
              </p>
              <p class="mt-0.5 text-xs text-muted-foreground">
                {{ $t("account.tracking.locationHint") }}
              </p>
            </div>
            <AppSerpLocationPicker
              v-model:location-code="locationCode"
              v-model:language-code="languageCode"
              only="location"
            />
          </div>

          <div
            class="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,320px)] sm:items-start"
          >
            <div>
              <p class="text-sm font-medium">
                {{ $t("account.tracking.language") }}
              </p>
              <p class="mt-0.5 text-xs text-muted-foreground">
                {{ $t("account.tracking.languageHint") }}
              </p>
            </div>
            <AppSerpLocationPicker
              v-model:location-code="locationCode"
              v-model:language-code="languageCode"
              only="language"
            />
          </div>

          <div
            class="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
          >
            <p class="text-sm font-medium">
              {{ $t("account.tracking.device") }}
            </p>
            <RhSegmented
              :model-value="form.device"
              :options="deviceOptions"
              :label="$t('account.tracking.device')"
              @update:model-value="form.device = $event as typeof form.device"
            />
          </div>

          <div
            class="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
          >
            <div>
              <p class="text-sm font-medium">
                {{ $t("account.tracking.frequency") }}
              </p>
              <p class="mt-0.5 text-xs text-muted-foreground">
                {{ $t("account.tracking.frequencyHint") }}
              </p>
            </div>
            <RhSegmented
              :model-value="form.fetchFrequency"
              :options="frequencyOptions"
              :label="$t('account.tracking.frequency')"
              @update:model-value="
                form.fetchFrequency = $event as typeof form.fetchFrequency
              "
            />
          </div>
        </CardContent>
      </Card>

      <p v-if="errorMessage" role="alert" class="text-sm text-destructive">
        {{ errorMessage }}
      </p>

      <div class="flex flex-wrap items-center gap-4">
        <Button type="submit" :disabled="!dirty" :loading="saving">
          {{ $t("account.tracking.save") }}
        </Button>
        <button
          v-if="hasStoredDefaults"
          type="button"
          class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
          :disabled="saving"
          @click="resetToSystem"
        >
          {{ $t("account.tracking.reset") }}
        </button>
      </div>
    </form>
  </AppAccountSettingsShell>
</template>
