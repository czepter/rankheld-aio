<script setup lang="ts">
/* The account's planned monthly budget next to the forecast of all projects. */
import { computed, ref, watch } from "vue";

import { parseBudgetInput } from "~/utils/account-tracking";

const props = defineProps<{
  budgetUsd: number | null;
  /** Forecast over every project of the account; the budget is account-wide. */
  forecastUsd: number;
}>();

const emit = defineEmits<{ saved: [] }>();

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const { usd } = useMoney();

const text = ref("");
const saving = ref(false);

watch(
  () => props.budgetUsd,
  (budget) => {
    text.value =
      budget === null
        ? ""
        : new Intl.NumberFormat(locale.value, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
            useGrouping: false,
          }).format(budget);
  },
  { immediate: true },
);

const parsed = computed(() => parseBudgetInput(text.value));

async function save() {
  const input = parsed.value;
  if (!input.ok || saving.value) return;
  saving.value = true;
  try {
    await $fetch("/api/account/tracking", {
      method: "PATCH",
      body: { monthlyBudgetUsd: input.value },
    });
    $toast.success(t("account.costs.budgetSaved"));
    emit("saved");
  } catch {
    $toast.error(t("account.costs.budgetSaveFailed"));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form @submit.prevent="save">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <label class="flex items-center gap-2 text-sm text-fg-2">
        <input
          v-model="text"
          type="text"
          inputmode="decimal"
          :aria-label="t('account.costs.planned')"
          :aria-invalid="!parsed.ok"
          :placeholder="t('account.costs.budgetPlaceholder')"
          class="h-[34px] w-[110px] rounded-md border border-line bg-field px-3 text-right text-sm text-fg outline-none focus-visible:border-ring aria-invalid:border-red"
        />
        {{ t("account.costs.perMonth") }}
      </label>
      <p class="ml-auto text-sm text-fg-2">
        {{ t("account.costs.forecastAll", { amount: usd(forecastUsd) }) }}
      </p>
      <RhButton :disabled="!parsed.ok || saving" @click="save">
        {{ t("account.costs.save") }}
      </RhButton>
    </div>
    <p v-if="!parsed.ok" role="alert" class="mt-2 text-[13px] text-red">
      {{ t("account.costs.budgetInvalid") }}
    </p>
  </form>
</template>
