<script setup lang="ts">
/* "Wettbewerber finden": the keywords and what to search them in. The paid
   button and its bar come in through the default slot. */
import { computed } from "vue";

import { Switch } from "~/components/ui/switch";
import { termsOf } from "~/utils/research-ui";
import {
  DISCOVERY_MAX_EXCLUDED_DOMAINS,
  DISCOVERY_MAX_KEYWORDS,
  DISCOVERY_RESULT_TYPES,
  type DiscoveryResultType,
} from "~~/shared/types/competitor-research";

export type KeywordSource = "tracked" | "saved" | "typed";

const source = defineModel<KeywordSource>("source", { required: true });
const text = defineModel<string>("text", { required: true });
const resultTypes = defineModel<DiscoveryResultType[]>("resultTypes", {
  required: true,
});
const excluded = defineModel<string>("excluded", { required: true });
const blocklist = defineModel<boolean>("blocklist", { required: true });

const props = defineProps<{
  /** Keywords entered, without empty lines and repeats. */
  count: number;
  trackedCount: number;
  savedCount: number;
  /** Only the first hundred of a longer list were taken over. */
  takenOf: number | null;
  error?: string | null;
}>();

const { t } = useI18n();

const sources = computed(() => [
  {
    value: "tracked",
    label: t("research.competitors.form.tracked"),
    count: String(props.trackedCount),
  },
  {
    value: "saved",
    label: t("research.competitors.form.saved"),
    count: String(props.savedCount),
  },
  { value: "typed", label: t("research.competitors.form.typed") },
]);

const excludedCount = computed(() => termsOf(excluded.value).length);

function toggleType(type: DiscoveryResultType) {
  resultTypes.value = resultTypes.value.includes(type)
    ? resultTypes.value.filter((v) => v !== type)
    : DISCOVERY_RESULT_TYPES.filter(
        (v) => v === type || resultTypes.value.includes(v),
      );
}

const FIELD =
  "w-full rounded-md border bg-field px-3 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring/50";
</script>

<template>
  <div class="flex flex-col gap-4">
    <h2 class="text-[15px] font-medium text-fg">
      {{ t("research.competitors.title") }}
    </h2>
    <div>
      <RhSegmented
        :model-value="source"
        :label="t('research.competitors.form.source')"
        :options="sources"
        @update:model-value="source = $event as KeywordSource"
      />
    </div>

    <label class="block">
      <span class="flex justify-between gap-3 text-[13px] text-fg-2">
        <span>{{ t("research.competitors.form.keywords") }}</span>
        <span
          :class="count > DISCOVERY_MAX_KEYWORDS ? 'text-red' : 'text-fg-3'"
          data-keyword-count
        >
          {{
            t("research.competitors.form.of", {
              count,
              max: DISCOVERY_MAX_KEYWORDS,
            })
          }}
        </span>
      </span>
      <textarea
        v-model="text"
        rows="6"
        :class="[FIELD, 'mt-1.5 py-2.5', error ? 'border-red' : 'border-line']"
        data-keywords-input
      />
    </label>
    <p v-if="takenOf" class="text-[13px] text-fg-2">
      {{
        t("research.competitors.form.firstOf", {
          max: DISCOVERY_MAX_KEYWORDS,
          total: takenOf,
        })
      }}
    </p>
    <p v-if="error" role="alert" class="text-[13px] text-red">{{ error }}</p>

    <div class="grid gap-4 sm:grid-cols-2">
      <div>
        <p class="mb-1.5 text-[13px] text-fg-2">
          {{ t("research.shared.market") }}
        </p>
        <slot name="market" />
      </div>
      <fieldset>
        <legend class="sr-only">
          {{ t("research.competitors.form.resultTypes") }}
        </legend>
        <p class="mb-2.5 flex justify-between text-[13px] text-fg-2">
          <span aria-hidden="true">{{
            t("research.competitors.form.resultTypes")
          }}</span>
          <span class="text-fg-3">{{
            t("research.competitors.form.atLeastOne")
          }}</span>
        </p>
        <div class="flex flex-wrap gap-x-4 gap-y-2">
          <label
            v-for="type in DISCOVERY_RESULT_TYPES"
            :key="type"
            class="flex cursor-pointer items-center gap-2 text-sm text-fg"
          >
            <input
              type="checkbox"
              class="size-4 accent-blue"
              :checked="resultTypes.includes(type)"
              :data-result-type="type"
              @change="toggleType(type)"
            />
            {{ t(`research.competitors.types.${type}`) }}
          </label>
        </div>
      </fieldset>
      <label class="block">
        <span class="flex justify-between text-[13px] text-fg-2">
          <span>{{ t("research.competitors.form.excluded") }}</span>
          <span class="text-fg-3">{{
            t("research.competitors.form.of", {
              count: excludedCount,
              max: DISCOVERY_MAX_EXCLUDED_DOMAINS,
            })
          }}</span>
        </span>
        <input
          v-model="excluded"
          type="text"
          autocapitalize="off"
          spellcheck="false"
          :placeholder="t('research.competitors.form.excludedPlaceholder')"
          :class="[FIELD, 'mt-1.5 h-[34px] border-line']"
        />
      </label>
      <label class="flex cursor-pointer items-center gap-2.5 self-end pb-1.5">
        <Switch
          :model-value="blocklist"
          @update:model-value="blocklist = $event"
        />
        <span class="text-sm text-fg">{{
          t("research.competitors.blocklist")
        }}</span>
      </label>
    </div>

    <slot />
  </div>
</template>
