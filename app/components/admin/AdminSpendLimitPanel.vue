<script setup lang="ts">
/* A project's own monthly limit, set in a side panel on the cost page. */
import { computed, ref, watch } from "vue";

import { parseBudgetInput } from "~/utils/account-tracking";
import type { ProviderCostProjectRow } from "~~/shared/types/provider-costs";

type Choice = "standard" | "own" | "none";

const props = defineProps<{
  /** The project being edited; `null` keeps the panel closed. */
  project: ProviderCostProjectRow | null;
  /** The limit of projects without their own value; `null` = no limit. */
  defaultUsd: number | null;
}>();

const emit = defineEmits<{ close: []; saved: [] }>();

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const { usd } = useMoney();

const choice = ref<Choice>("standard");
const amount = ref("");
const saving = ref(false);
const invalid = ref(false);

const decimal = (value: number) =>
  new Intl.NumberFormat(locale.value, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(value);

watch(
  () => props.project,
  (project) => {
    if (!project) return;
    const limit = project.limit;
    choice.value =
      limit?.source === "own"
        ? "own"
        : limit?.source === "none" && props.defaultUsd !== null
          ? "none"
          : "standard";
    amount.value =
      limit?.source === "own" && limit.limitUsd !== null
        ? decimal(limit.limitUsd)
        : "";
    invalid.value = false;
  },
  { immediate: true },
);

const options = computed(() => [
  {
    value: "standard" as const,
    label: t("admin.costs.panel.standard"),
    hint:
      props.defaultUsd === null
        ? t("admin.costs.panel.standardNone")
        : t("admin.costs.panel.standardHint", {
            amount: usd(props.defaultUsd),
          }),
  },
  { value: "own" as const, label: t("admin.costs.panel.own"), hint: null },
  {
    value: "none" as const,
    label: t("admin.costs.panel.none"),
    hint: t("admin.costs.panel.noneHint"),
  },
]);

async function save() {
  const project = props.project;
  if (!project?.projectCuid || saving.value) return;

  let monthlyUsd: number | null | "inherit" = "inherit";
  if (choice.value === "none") monthlyUsd = null;
  if (choice.value === "own") {
    const parsed = parseBudgetInput(amount.value);
    if (!parsed.ok || parsed.value === null) {
      invalid.value = true;
      return;
    }
    monthlyUsd = parsed.value;
  }

  saving.value = true;
  try {
    await $fetch(
      `/api/admin/projects/${encodeURIComponent(project.projectCuid)}/spend-limit`,
      { method: "PUT", body: { monthlyUsd } },
    );
    $toast.success(t("admin.costs.panel.saved"));
    emit("saved");
  } catch {
    $toast.error(t("admin.costs.panel.failed"));
  } finally {
    saving.value = false;
  }
}

const open = computed({
  get: () => props.project !== null,
  set: (value: boolean) => {
    if (!value) emit("close");
  },
});
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      :close-label="$t('detail.common.close')"
      class="w-full max-w-full gap-0 overflow-y-auto border-line bg-overlay px-6 py-6 text-fg sm:max-w-[500px]"
    >
      <template v-if="project">
        <SheetTitle
          class="pr-8 font-serif text-[22px] font-normal break-words text-fg"
        >
          {{ t("admin.costs.panel.title", { name: project.name }) }}
        </SheetTitle>
        <SheetDescription class="mt-2 text-sm text-fg-2">
          {{
            t("admin.costs.panel.soFar", {
              amount: usd(project.monthChargedUsd ?? 0),
            })
          }}
        </SheetDescription>

        <div
          role="radiogroup"
          :aria-label="t('admin.costs.limit')"
          class="mt-4 flex flex-col gap-2"
        >
          <label
            v-for="option in options"
            :key="option.value"
            class="flex cursor-pointer gap-3 rounded-md border px-3.5 py-3 has-focus-visible:outline-2 has-focus-visible:outline-ring"
            :class="
              choice === option.value
                ? 'border-blue bg-raised'
                : 'border-line bg-card'
            "
          >
            <input
              type="radio"
              name="spend-limit"
              class="mt-1 accent-blue"
              :value="option.value"
              :checked="choice === option.value"
              @change="choice = option.value"
            />
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-fg">{{
                option.label
              }}</span>
              <span v-if="option.hint" class="block text-[13.5px] text-fg-2">{{
                option.hint
              }}</span>
              <span
                v-if="option.value === 'own'"
                class="mt-2 flex items-center gap-1.5 text-[13.5px] text-fg-2"
              >
                <input
                  v-model="amount"
                  type="text"
                  inputmode="decimal"
                  :aria-label="t('admin.costs.panel.own')"
                  :aria-invalid="invalid"
                  class="h-[34px] w-[110px] rounded-md border border-line bg-field px-3 text-right text-sm text-fg outline-none focus-visible:border-ring aria-invalid:border-red"
                  @focus="choice = 'own'"
                  @input="invalid = false"
                />
                {{ t("admin.costs.panel.perMonth") }}
              </span>
              <span
                v-if="option.value === 'own' && invalid"
                role="alert"
                class="mt-1.5 block text-[13px] text-red"
              >
                {{ t("admin.costs.panel.invalid") }}
              </span>
            </span>
          </label>
        </div>

        <div class="mt-5 flex justify-end gap-2">
          <RhButton variant="secondary" @click="emit('close')">
            {{ t("admin.costs.panel.cancel") }}
          </RhButton>
          <RhButton :disabled="saving" @click="save">
            {{ t("admin.costs.panel.save") }}
          </RhButton>
        </div>
      </template>
    </SheetContent>
  </Sheet>
</template>
