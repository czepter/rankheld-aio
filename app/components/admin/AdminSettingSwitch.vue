<script setup lang="ts">
/* One boolean instance setting, saved as it is flipped. */
import {
  INSTANCE_SETTINGS,
  type InstanceSettingKey,
  type InstanceSettingValues,
} from "~~/shared/utils/instance-settings";

type BooleanSettingKey = {
  [K in InstanceSettingKey]: InstanceSettingValues[K] extends boolean
    ? K
    : never;
}[InstanceSettingKey];
type Stored = { values: InstanceSettingValues };

const props = defineProps<{ settingKey: BooleanSettingKey; label: string }>();

const { t } = useI18n();
const { $toast } = useNuxtApp();
const id = useId();

/* The server render needs the session cookie, or this answers 401. */
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const { data, error, refresh } = await useAsyncData(
  `admin-setting:${props.settingKey}`,
  () => $fetch<Stored>("/api/admin/settings", { headers }),
);

const on = ref<boolean>(INSTANCE_SETTINGS[props.settingKey].default);
watch(
  data,
  (stored) => {
    if (stored) on.value = stored.values[props.settingKey];
  },
  { immediate: true },
);

const saving = ref(false);
async function change(next: boolean) {
  if (saving.value) return;
  const previous = on.value;
  on.value = next;
  saving.value = true;
  try {
    await $fetch("/api/admin/settings", {
      method: "PATCH",
      body: { [props.settingKey]: next },
    });
    $toast.success(t("admin.invitations.settingSaved"));
  } catch {
    on.value = previous;
    $toast.error(t("admin.invitations.settingFailed"));
  }
  saving.value = false;
}
</script>

<template>
  <RhCard>
    <div
      v-if="error"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 text-sm text-fg"
    >
      {{ t("admin.invitations.settingLoadFailed") }}
      <RhButton variant="secondary" @click="refresh()">
        {{ t("admin.invitations.retry") }}
      </RhButton>
    </div>
    <div v-else class="flex items-center justify-between gap-4">
      <label :for="id" class="min-w-0 text-[14.5px] font-medium text-fg">
        {{ label }}
      </label>
      <Switch
        :id="id"
        :model-value="on"
        :disabled="saving"
        @update:model-value="change"
      />
    </div>
  </RhCard>
</template>
