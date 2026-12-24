<script setup lang="ts">
/* The SERP depth of one account, or the instance value. */
import type { AccountSerpDepth } from "~~/shared/types/account-serp-depth";
import { SERP_DEPTH_CHOICES } from "~~/shared/utils/serp-depth";

const props = defineProps<{ userId: string }>();

/* A select item cannot carry an empty value. */
const INSTANCE = "instance";

const { t } = useI18n();
const { $toast } = useNuxtApp();
const url = `/api/admin/users/${encodeURIComponent(props.userId)}/serp-depth`;

const { data, error, refresh } = await useFetch<AccountSerpDepth>(url);

const choice = ref(INSTANCE);
const saving = ref(false);

watch(
  () => data.value?.serpDepth,
  (depth) => {
    choice.value = String(depth ?? INSTANCE);
  },
  { immediate: true },
);

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    data.value = await $fetch<AccountSerpDepth>(url, {
      method: "PUT",
      body: {
        serpDepth: choice.value === INSTANCE ? null : Number(choice.value),
      },
    });
    $toast.success(t("admin.user.serpDepth.saved"));
  } catch (failure) {
    const { statusMessage, message } = failure as {
      statusMessage?: string;
      message?: string;
    };
    $toast.error(t("admin.user.serpDepth.saveFailed"), {
      description: statusMessage ?? message,
    });
  }
  saving.value = false;
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>{{ $t("admin.user.serpDepth.heading") }}</CardTitle>
    </CardHeader>
    <CardContent>
      <div
        v-if="error || !data"
        role="alert"
        class="flex flex-wrap items-center justify-between gap-3 text-sm"
      >
        {{ $t("admin.user.serpDepth.loadFailed") }}
        <Button variant="outline" @click="refresh()">
          {{ $t("cost.confirm.retry") }}
        </Button>
      </div>
      <form v-else id="admin-user-depth-form" @submit.prevent="save">
        <Field>
          <FieldLabel for="user-serp-depth">{{
            $t("admin.user.serpDepth.label")
          }}</FieldLabel>
          <Select
            :model-value="choice"
            @update:model-value="choice = String($event)"
          >
            <SelectTrigger id="user-serp-depth" class="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem :value="INSTANCE">
                {{
                  $t("admin.user.serpDepth.instance", {
                    depth: data.instanceSerpDepth,
                  })
                }}
              </SelectItem>
              <SelectItem
                v-for="depth in SERP_DEPTH_CHOICES"
                :key="depth"
                :value="String(depth)"
              >
                {{ $t("admin.user.serpDepth.top", { depth }) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </form>
    </CardContent>
    <CardFooter v-if="data && !error">
      <Button type="submit" form="admin-user-depth-form" :loading="saving">
        {{ $t("admin.user.save") }}
      </Button>
    </CardFooter>
  </Card>
</template>
