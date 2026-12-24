<script setup lang="ts">
/*
 * Who sees AI visibility on this instance and which AI searches it asks
 * (RANKH-110). At least one AI search stays on: the last one is locked.
 */
import { computed, reactive, ref, watch } from "vue";

import { PROJECTS_DATA_KEY } from "~/composables/useProjectData";
import { ENGINE_ORDER } from "~/utils/ai-visibility";
import type {
  InstanceSettingKey,
  InstanceSettingValues,
} from "~~/shared/utils/instance-settings";

type Access = InstanceSettingValues["aiVisibility.access"];
type Stored = {
  values: InstanceSettingValues;
  /** Keys whose stored value does not fit; `values` then holds the default. */
  invalid: InstanceSettingKey[];
};

const ACCESS: readonly Access[] = ["off", "admins", "everyone"];

const { t } = useI18n();
const { $toast } = useNuxtApp();
const id = useId();

/* The server render needs the session cookie, or this answers 401. */
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const {
  data: stored,
  error,
  refresh,
} = await useAsyncData("admin-ai-visibility-settings", () =>
  $fetch<Stored>("/api/admin/settings", { headers }),
);

const form = reactive({
  access: "off" as Access,
  engines: [...ENGINE_ORDER] as string[],
});

function fill() {
  const values = stored.value?.values;
  if (!values) return;
  form.access = values["aiVisibility.access"];
  form.engines = [...values["aiVisibility.engines"]];
}
watch(stored, fill, { immediate: true });

const isInvalidStored = (key: InstanceSettingKey) =>
  stored.value?.invalid.includes(key) ?? false;

const isOn = (engine: string) => form.engines.includes(engine);
/* The only switched-on AI search cannot be switched off. */
const isLast = (engine: string) => form.engines.length === 1 && isOn(engine);

function toggle(engine: string, on: boolean) {
  if (!on && isLast(engine)) return;
  form.engines = ENGINE_ORDER.filter((name) =>
    name === engine ? on : form.engines.includes(name),
  );
}

const lastEngine = computed(() =>
  form.engines.length === 1 ? form.engines[0]! : null,
);

/** What differs from the stored values, plus every stored value to repair. */
const patch = computed(() => {
  const values = stored.value?.values;
  const changes: Partial<Record<InstanceSettingKey, unknown>> = {};
  if (!values) return changes;
  if (
    form.access !== values["aiVisibility.access"] ||
    isInvalidStored("aiVisibility.access")
  ) {
    changes["aiVisibility.access"] = form.access;
  }
  const before = [...values["aiVisibility.engines"]].sort().join();
  if (
    [...form.engines].sort().join() !== before ||
    isInvalidStored("aiVisibility.engines")
  ) {
    changes["aiVisibility.engines"] = form.engines;
  }
  return changes;
});

const saving = ref(false);
async function save() {
  if (saving.value || form.engines.length === 0) return;
  if (Object.keys(patch.value).length === 0) return;
  saving.value = true;
  const accessChanged = "aiVisibility.access" in patch.value;
  try {
    stored.value = await $fetch<Stored>("/api/admin/settings", {
      method: "PATCH",
      body: patch.value,
    });
    $toast.success(t("admin.aiVisibility.saved"));
    /* The project list says per project whether the sidebar entry is drawn:
       without asking again it keeps the old answer until a reload. */
    if (accessChanged) void refreshNuxtData(PROJECTS_DATA_KEY);
  } catch {
    $toast.error(t("admin.aiVisibility.saveFailed"));
  } finally {
    saving.value = false;
  }
}

const engineName = (engine: string) => t(`aiVisibility.engines.${engine}`);

const ROW =
  "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line-soft py-3.5 last:border-b-0";
</script>

<template>
  <div
    v-if="error"
    role="alert"
    data-ai-settings-error
    class="flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm text-fg"
  >
    {{ t("admin.aiVisibility.loadFailed") }}
    <RhButton variant="secondary" @click="refresh()">
      {{ t("admin.aiVisibility.retry") }}
    </RhButton>
  </div>

  <RhCard
    v-else-if="stored"
    :title="t('admin.aiVisibility.title')"
    :subtitle="t('admin.aiVisibility.applies')"
  >
    <form class="mt-3" @submit.prevent="save">
      <div :class="ROW">
        <div class="min-w-0">
          <p :id="`${id}-access`" class="text-[14.5px] font-medium text-fg">
            {{ t("admin.aiVisibility.access") }}
          </p>
          <p
            v-if="form.access === 'admins'"
            class="text-[13.5px] text-fg-2"
            data-admins-hint
          >
            {{ t("admin.aiVisibility.adminsHint") }}
          </p>
          <p
            v-if="isInvalidStored('aiVisibility.access')"
            role="alert"
            class="mt-1 text-[13px] text-red"
          >
            {{ t("admin.aiVisibility.storedInvalid") }}
          </p>
        </div>
        <Select
          :model-value="form.access"
          :disabled="saving"
          @update:model-value="form.access = $event as Access"
        >
          <SelectTrigger
            class="w-[170px]"
            data-access
            :aria-labelledby="`${id}-access`"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="option in ACCESS" :key="option" :value="option">
              {{ t(`admin.aiVisibility.accessOptions.${option}`) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <fieldset class="py-3.5">
        <legend class="text-[14.5px] font-medium text-fg">
          {{ t("admin.aiVisibility.engines") }}
        </legend>
        <p
          v-if="isInvalidStored('aiVisibility.engines')"
          role="alert"
          class="mt-1 text-[13px] text-red"
        >
          {{ t("admin.aiVisibility.storedInvalid") }}
        </p>
        <ul class="mt-2 divide-y divide-line-soft">
          <li
            v-for="engine in ENGINE_ORDER"
            :key="engine"
            class="flex items-center justify-between gap-4 py-2.5"
          >
            <label :for="`${id}-${engine}`" class="min-w-0 text-[14px] text-fg">
              {{ engineName(engine) }}
            </label>
            <Switch
              :id="`${id}-${engine}`"
              :data-engine="engine"
              :model-value="isOn(engine)"
              :disabled="saving || isLast(engine)"
              :aria-describedby="
                isLast(engine) ? `${id}-last-engine` : undefined
              "
              @update:model-value="toggle(engine, $event)"
            />
          </li>
        </ul>
        <p
          v-if="lastEngine"
          :id="`${id}-last-engine`"
          class="mt-1 text-[13px] text-fg-2"
          data-last-engine
        >
          {{
            t("admin.aiVisibility.lastEngine", {
              engine: engineName(lastEngine),
            })
          }}
        </p>
      </fieldset>

      <div class="flex justify-end gap-2 border-t border-line pt-4">
        <RhButton variant="secondary" @click="fill">
          {{ t("admin.aiVisibility.reset") }}
        </RhButton>
        <RhButton
          data-ai-settings-save
          :disabled="saving || Object.keys(patch).length === 0"
          @click="save"
        >
          {{ t("admin.aiVisibility.save") }}
        </RhButton>
      </div>
    </form>
  </RhCard>
</template>
