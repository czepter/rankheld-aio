<script setup lang="ts">
/* The monthly spend cap of one account. An empty field is unlimited. */
import type { AccountSpendLimit } from "~~/shared/types/spend";
import { formatUsd } from "~~/shared/utils/money";

const props = defineProps<{ userId: string }>();

const MAX_USD = 1_000_000;

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const url = `/api/admin/users/${encodeURIComponent(props.userId)}/spend-limit`;

const { data, error, refresh } = await useFetch<AccountSpendLimit>(url);

const text = ref("");
const invalid = ref(false);
const saving = ref(false);

watch(
  () => data.value?.monthlySpendUsd,
  (limit) => {
    text.value =
      limit === null || limit === undefined
        ? ""
        : new Intl.NumberFormat(locale.value, {
            useGrouping: false,
          }).format(limit);
  },
  { immediate: true },
);
watch(text, () => {
  invalid.value = false;
});

async function write(monthlySpendUsd: number | null) {
  saving.value = true;
  try {
    data.value = await $fetch<AccountSpendLimit>(url, {
      method: "PUT",
      body: { monthlySpendUsd },
    });
    $toast.success(
      t(
        monthlySpendUsd === null
          ? "admin.user.spendLimit.removed"
          : "admin.user.spendLimit.saved",
      ),
    );
  } catch (failure) {
    const { statusMessage, message } = failure as {
      statusMessage?: string;
      message?: string;
    };
    $toast.error(t("admin.user.spendLimit.saveFailed"), {
      description: statusMessage ?? message,
    });
  }
  saving.value = false;
}

function save() {
  if (saving.value) return;
  const raw = String(text.value).trim();
  if (raw === "") return write(null);
  const value = Number(raw.replace(",", "."));
  if (!/^\d+([.,]\d{1,2})?$/.test(raw) || value > MAX_USD) {
    invalid.value = true;
    return;
  }
  return write(value);
}

async function remove() {
  if (saving.value) return;
  await write(null);
  text.value = "";
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>{{ $t("admin.user.spendLimit.heading") }}</CardTitle>
    </CardHeader>
    <CardContent>
      <div
        v-if="error || !data"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-3 text-sm"
      >
        {{ $t("admin.user.spendLimit.loadFailed") }}
        <Button variant="outline" @click="refresh()">
          {{ $t("cost.confirm.retry") }}
        </Button>
      </div>
      <form v-else id="admin-user-spend-form" novalidate @submit.prevent="save">
        <Field :data-invalid="invalid">
          <FieldLabel for="user-spend-limit">{{
            $t("admin.user.spendLimit.label")
          }}</FieldLabel>
          <Input
            id="user-spend-limit"
            v-model="text"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            :aria-invalid="invalid"
            :aria-describedby="
              invalid
                ? 'user-spend-limit-hint user-spend-limit-error'
                : 'user-spend-limit-hint'
            "
          />
          <p id="user-spend-limit-hint" class="text-muted-foreground text-xs">
            {{ $t("admin.user.spendLimit.hint") }}
          </p>
          <p
            v-if="invalid"
            id="user-spend-limit-error"
            role="alert"
            class="text-destructive text-sm"
          >
            {{
              $t("admin.user.spendLimit.invalid", {
                max: formatUsd(MAX_USD, locale),
              })
            }}
          </p>
        </Field>
        <p class="text-muted-foreground mt-3 text-sm" aria-live="polite">
          {{
            $t("admin.user.spendLimit.used", {
              used: formatUsd(data.spentUsd, locale),
              planned: formatUsd(data.remainingPlannedUsd, locale),
            })
          }}
        </p>
      </form>
    </CardContent>
    <CardFooter v-if="data && !error" class="flex flex-wrap gap-2">
      <Button type="submit" form="admin-user-spend-form" :loading="saving">
        {{ $t("admin.user.save") }}
      </Button>
      <Button
        v-if="data.monthlySpendUsd !== null"
        variant="outline"
        :disabled="saving"
        @click="remove"
      >
        {{ $t("admin.user.spendLimit.remove") }}
      </Button>
    </CardFooter>
  </Card>
</template>
