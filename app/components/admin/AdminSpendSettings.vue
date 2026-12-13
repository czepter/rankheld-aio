<script setup lang="ts">
/* The instance's cost limits, with what today and this month already cost. */
import { computed, reactive, ref, watch } from "vue";

import { parseBudgetInput } from "~/utils/account-tracking";
import type { ProviderCostsReport } from "~~/shared/types/provider-costs";
import {
  SPEND_LIMIT_KEYS,
  type InstanceSettingKey,
  type InstanceSettingValues,
} from "~~/shared/utils/instance-settings";

type Stored = {
  values: InstanceSettingValues;
  /** Keys whose stored value does not fit; `values` then holds the default. */
  invalid: InstanceSettingKey[];
};

type LimitKey = (typeof SPEND_LIMIT_KEYS)[number];

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const { usd } = useMoney();

/* The server render needs the session cookie, or these answer 401. */
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const {
  data: stored,
  error,
  refresh,
} = await useAsyncData("admin-spend-settings", () =>
  $fetch<Stored>("/api/admin/settings", { headers }),
);

const { data: today } = await useAsyncData("admin-spend-today", () =>
  $fetch<ProviderCostsReport>("/api/admin/provider-costs", {
    query: { period: "today" },
    headers,
  }),
);

const form = reactive({
  "spend.instanceDailyUsd": "",
  "spend.instanceMonthlyUsd": "",
  "spend.projectMonthlyDefaultUsd": "",
  ceiling: "",
  owners: true,
  backlinks: false,
});

const decimal = (value: number) =>
  new Intl.NumberFormat(locale.value, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(value);

function fill() {
  const values = stored.value?.values;
  if (!values) return;
  for (const key of SPEND_LIMIT_KEYS) {
    const value = values[key];
    form[key] = value === null ? "" : decimal(value);
  }
  form.ceiling = String(values["spend.adhocCeilingPercent"]);
  form.owners = values["spend.ownersSeeAmounts"];
  form.backlinks = values["backlinks.enabled"];
}
watch(stored, fill, { immediate: true });

const isInvalidStored = (key: InstanceSettingKey) =>
  stored.value?.invalid.includes(key) ?? false;

const limitInput = (key: LimitKey) => parseBudgetInput(form[key]);

const ceilingInput = computed(() => {
  const value = Number(form.ceiling.trim());
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null;
});

const nothingSet = computed(() =>
  SPEND_LIMIT_KEYS.every(
    (key) => stored.value?.values[key] === null && !isInvalidStored(key),
  ),
);

/** What differs from the stored values, plus every stored value to repair. */
const patch = computed(() => {
  const values = stored.value?.values;
  const changes: Partial<Record<InstanceSettingKey, unknown>> = {};
  if (!values) return changes;
  for (const key of SPEND_LIMIT_KEYS) {
    const input = limitInput(key);
    if (input.ok && (input.value !== values[key] || isInvalidStored(key))) {
      changes[key] = input.value;
    }
  }
  const ceiling = ceilingInput.value;
  const ceilingKey = "spend.adhocCeilingPercent";
  if (
    ceiling !== null &&
    (ceiling !== values[ceilingKey] || isInvalidStored(ceilingKey))
  ) {
    changes[ceilingKey] = ceiling;
  }
  const ownersKey = "spend.ownersSeeAmounts";
  if (form.owners !== values[ownersKey] || isInvalidStored(ownersKey)) {
    changes[ownersKey] = form.owners;
  }
  const backlinksKey = "backlinks.enabled";
  if (
    form.backlinks !== values[backlinksKey] ||
    isInvalidStored(backlinksKey)
  ) {
    changes[backlinksKey] = form.backlinks;
  }
  return changes;
});

const valid = computed(
  () =>
    SPEND_LIMIT_KEYS.every((key) => limitInput(key).ok) &&
    ceilingInput.value !== null,
);

const saving = ref(false);
async function save() {
  if (saving.value || !valid.value) return;
  if (Object.keys(patch.value).length === 0) return;
  saving.value = true;
  try {
    stored.value = await $fetch<Stored>("/api/admin/settings", {
      method: "PATCH",
      body: patch.value,
    });
    $toast.success(t("admin.limits.saved"));
  } catch {
    $toast.error(t("admin.limits.saveFailed"));
  } finally {
    saving.value = false;
  }
}

/* The instance day is a UTC day; the reader gets the local clock. */
const resetTime = computed(() => {
  const now = new Date();
  return new Intl.DateTimeFormat(locale.value, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(
    new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
    ),
  );
});

/** What counts against a stored limit right now. */
function usage(key: LimitKey) {
  const instance = today.value?.instance;
  const limit = stored.value?.values[key] ?? null;
  if (!instance || limit === null) return null;
  if (key === "spend.projectMonthlyDefaultUsd") return null;
  const spent =
    key === "spend.instanceDailyUsd" ? instance.todayUsd : instance.monthUsd;
  return {
    text:
      key === "spend.instanceDailyUsd"
        ? t("admin.limits.today", { amount: usd(spent) })
        : usd(spent),
    share: limit > 0 ? Math.min(100, (spent / limit) * 100) : 100,
    reached: spent >= limit,
  };
}

const limitRows = computed(() => [
  {
    key: "spend.instanceDailyUsd" as const,
    label: t("admin.limits.daily"),
    hint: t("admin.limits.dailyHint", { time: resetTime.value }),
  },
  {
    key: "spend.instanceMonthlyUsd" as const,
    label: t("admin.limits.monthly"),
    hint: null,
  },
  {
    key: "spend.projectMonthlyDefaultUsd" as const,
    label: t("admin.limits.project"),
    hint: t("admin.limits.projectHint"),
  },
]);

const ROW =
  "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line-soft py-3.5 last:border-b-0";
const INPUT =
  "h-[34px] w-[110px] rounded-md border border-line bg-field px-3 text-right text-sm text-fg outline-none focus-visible:border-ring aria-invalid:border-red";
</script>

<template>
  <div
    v-if="error"
    role="alert"
    class="flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm text-fg"
  >
    {{ t("admin.limits.loadFailed") }}
    <RhButton variant="secondary" @click="refresh()">
      {{ t("cost.confirm.retry") }}
    </RhButton>
  </div>

  <RhCard
    v-else-if="stored"
    :title="t('admin.limits.title')"
    :subtitle="t('admin.limits.mail')"
  >
    <div
      v-if="nothingSet"
      role="status"
      class="mt-4 flex items-center gap-2.5 rounded-md bg-amber-bg px-3.5 py-3 text-[13.5px] font-medium text-fg"
    >
      <Icon
        name="lucide:info"
        class="size-4 shrink-0 text-amber"
        aria-hidden="true"
      />
      {{ t("admin.limits.none") }}
    </div>

    <form class="mt-3" @submit.prevent="save">
      <div v-for="row in limitRows" :key="row.key" :class="ROW">
        <div class="min-w-0">
          <p class="text-[14.5px] font-medium text-fg">{{ row.label }}</p>
          <p v-if="row.hint" class="text-[13.5px] text-fg-2">{{ row.hint }}</p>
          <p
            v-if="isInvalidStored(row.key)"
            role="alert"
            :data-invalid-stored="row.key"
            class="mt-1 text-[13px] text-red"
          >
            {{ t("admin.limits.storedInvalidLimit") }}
          </p>
          <p
            v-if="!limitInput(row.key).ok"
            role="alert"
            class="mt-1 text-[13px] text-red"
          >
            {{ t("admin.limits.invalidAmount") }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span class="flex items-center gap-2">
            <input
              v-model="form[row.key]"
              type="text"
              inputmode="decimal"
              :name="row.key"
              :aria-label="row.label"
              :aria-invalid="!limitInput(row.key).ok"
              :placeholder="t('admin.limits.placeholder')"
              :class="INPUT"
            />
            <span v-if="form[row.key]" class="text-sm text-fg-2">$</span>
          </span>
          <span v-if="usage(row.key)" class="flex items-center gap-3">
            <span class="text-[13.5px] whitespace-nowrap text-fg-2">{{
              usage(row.key)!.text
            }}</span>
            <span
              class="block h-1.5 w-[120px] overflow-hidden rounded-full bg-track"
              aria-hidden="true"
            >
              <span
                class="block h-full rounded-full"
                :class="usage(row.key)!.reached ? 'bg-red' : 'bg-blue'"
                :style="{ width: `${usage(row.key)!.share}%` }"
              />
            </span>
          </span>
        </div>
      </div>

      <div :class="ROW">
        <div class="min-w-0">
          <p class="text-[14.5px] font-medium text-fg">
            {{ t("admin.limits.ceiling") }}
          </p>
          <p class="text-[13.5px] text-fg-2">
            {{ t("admin.limits.ceilingHint") }}
          </p>
          <p
            v-if="isInvalidStored('spend.adhocCeilingPercent')"
            role="alert"
            class="mt-1 text-[13px] text-red"
          >
            {{ t("admin.limits.storedInvalid") }}
          </p>
          <p
            v-if="ceilingInput === null"
            role="alert"
            class="mt-1 text-[13px] text-red"
          >
            {{ t("admin.limits.invalidPercent") }}
          </p>
        </div>
        <span class="flex items-center gap-2">
          <input
            v-model="form.ceiling"
            type="text"
            inputmode="numeric"
            name="spend.adhocCeilingPercent"
            :aria-label="t('admin.limits.ceiling')"
            :aria-invalid="ceilingInput === null"
            :class="INPUT"
          />
          <span class="text-sm text-fg-2">%</span>
        </span>
      </div>

      <div :class="ROW">
        <div class="min-w-0">
          <p class="text-[14.5px] font-medium text-fg">
            {{ t("admin.limits.owners") }}
          </p>
          <p class="text-[13.5px] text-fg-2">
            {{ t("admin.limits.ownersHint") }}
          </p>
          <p
            v-if="isInvalidStored('spend.ownersSeeAmounts')"
            role="alert"
            class="mt-1 text-[13px] text-red"
          >
            {{ t("admin.limits.storedInvalid") }}
          </p>
        </div>
        <Switch v-model="form.owners" :aria-label="t('admin.limits.owners')" />
      </div>

      <div :class="ROW">
        <div class="min-w-0">
          <p class="text-[14.5px] font-medium text-fg">
            {{ t("admin.limits.backlinks") }}
          </p>
          <p class="text-[13.5px] text-fg-2">
            {{ t("admin.limits.backlinksHint") }}
          </p>
          <p
            v-if="isInvalidStored('backlinks.enabled')"
            role="alert"
            class="mt-1 text-[13px] text-red"
          >
            {{ t("admin.limits.storedInvalid") }}
          </p>
        </div>
        <Switch
          v-model="form.backlinks"
          :aria-label="t('admin.limits.backlinks')"
        />
      </div>

      <div class="flex justify-end gap-2 border-t border-line pt-4">
        <RhButton variant="secondary" @click="fill">
          {{ t("admin.limits.reset") }}
        </RhButton>
        <RhButton
          :disabled="saving || !valid || Object.keys(patch).length === 0"
          @click="save"
        >
          {{ t("admin.limits.save") }}
        </RhButton>
      </div>
    </form>
  </RhCard>
</template>
