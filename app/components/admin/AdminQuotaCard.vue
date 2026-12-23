<script setup lang="ts">
/* The weekly measurement quota of one account. An empty field is unlimited. */
import {
  MAX_WEEKLY_MEASUREMENTS,
  type AccountMeasurementQuota,
} from "~~/shared/utils/measurement-quota";

const props = defineProps<{ userId: string }>();

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const url = `/api/admin/users/${encodeURIComponent(props.userId)}/quota`;

const { data, error, refresh } = await useFetch<AccountMeasurementQuota>(url);

const text = ref("");
const invalid = ref(false);
const saving = ref(false);

watch(
  () => data.value?.weeklyMeasurements,
  (limit) => {
    text.value = limit === null || limit === undefined ? "" : String(limit);
  },
  { immediate: true },
);
watch(text, () => {
  invalid.value = false;
});

const format = (value: number) =>
  new Intl.NumberFormat(locale.value).format(value);

async function write(weeklyMeasurements: number | null) {
  saving.value = true;
  try {
    data.value = await $fetch<AccountMeasurementQuota>(url, {
      method: "PUT",
      body: { weeklyMeasurements },
    });
    $toast.success(
      t(
        weeklyMeasurements === null
          ? "admin.user.quota.removed"
          : "admin.user.quota.saved",
      ),
    );
  } catch (failure) {
    const { statusMessage, message } = failure as {
      statusMessage?: string;
      message?: string;
    };
    $toast.error(t("admin.user.quota.saveFailed"), {
      description: statusMessage ?? message,
    });
  }
  saving.value = false;
}

function save() {
  if (saving.value) return;
  const raw = String(text.value).trim();
  if (raw === "") return write(null);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value > MAX_WEEKLY_MEASUREMENTS) {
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
      <CardTitle>{{ $t("admin.user.quota.heading") }}</CardTitle>
    </CardHeader>
    <CardContent>
      <div
        v-if="error || !data"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-3 text-sm"
      >
        {{ $t("admin.user.quota.loadFailed") }}
        <Button variant="outline" @click="refresh()">
          {{ $t("cost.confirm.retry") }}
        </Button>
      </div>
      <form v-else id="admin-user-quota-form" novalidate @submit.prevent="save">
        <Field :data-invalid="invalid">
          <FieldLabel for="user-quota">{{ $t("quota.label") }}</FieldLabel>
          <Input
            id="user-quota"
            v-model="text"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            :aria-invalid="invalid"
            :aria-describedby="
              invalid ? 'user-quota-hint user-quota-error' : 'user-quota-hint'
            "
          />
          <p id="user-quota-hint" class="text-muted-foreground text-xs">
            {{ $t("admin.user.quota.hint") }}
          </p>
          <p
            v-if="invalid"
            id="user-quota-error"
            role="alert"
            class="text-destructive text-sm"
          >
            {{
              $t("admin.user.quota.invalid", {
                max: format(MAX_WEEKLY_MEASUREMENTS),
              })
            }}
          </p>
        </Field>
        <p class="text-muted-foreground mt-3 text-sm" aria-live="polite">
          {{ $t("admin.user.quota.used", { used: format(data.used) }) }}
        </p>
      </form>
    </CardContent>
    <CardFooter v-if="data && !error" class="flex flex-wrap gap-2">
      <Button type="submit" form="admin-user-quota-form" :loading="saving">
        {{ $t("admin.user.save") }}
      </Button>
      <Button
        v-if="data.weeklyMeasurements !== null"
        variant="outline"
        :disabled="saving"
        @click="remove"
      >
        {{ $t("admin.user.quota.remove") }}
      </Button>
    </CardFooter>
  </Card>
</template>
