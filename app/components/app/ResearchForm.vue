<script setup lang="ts">
/*
 * The search form of keyword research. On a phone it folds into a summary once
 * there is a result (`collapsible`).
 */
import { computed, ref } from "vue";

import { seedTerms, type ResearchForm } from "~/utils/research-keywords";
import {
  KEYWORD_RESEARCH_LIMITS,
  KEYWORD_RESEARCH_SOURCES,
  MAX_RESEARCH_SEEDS,
  type KeywordResearchLimit,
  type KeywordResearchSource,
} from "~~/shared/types/keyword-research";

const form = defineModel<ResearchForm>({ required: true });
const props = defineProps<{
  /** Set while the project cannot start a paid search. */
  blocked?: boolean;
  collapsible?: boolean;
  /** "Jena · Deutsch", for the folded summary. */
  market: string;
}>();
const emit = defineEmits<{ search: []; reset: [] }>();

const { t } = useI18n();

const terms = computed(() => seedTerms(form.value.seeds));
const tooMany = computed(() => terms.value.length > MAX_RESEARCH_SEEDS);
const canSearch = computed(
  () => terms.value.length > 0 && !tooMany.value && !props.blocked,
);

const unfolded = ref(false);
const folded = computed(() => props.collapsible && !unfolded.value);

const set = <K extends keyof ResearchForm>(key: K, value: ResearchForm[K]) => {
  form.value = { ...form.value, [key]: value };
};

const limits = KEYWORD_RESEARCH_LIMITS.map((limit) => ({
  value: String(limit),
  label: String(limit),
}));
const sources = computed(() =>
  KEYWORD_RESEARCH_SOURCES.map((source) => ({
    value: source,
    label: t(`research.keywords.form.sources.${source}`),
  })),
);
const summary = computed(() =>
  t("research.keywords.form.summary", {
    limit: form.value.limit,
    source: t(`research.keywords.form.sources.${form.value.source}`),
  }),
);

function submit() {
  if (!canSearch.value) return;
  unfolded.value = false;
  emit("search");
}
</script>

<template>
  <RhCard class="p-0!">
    <div v-if="folded" class="flex flex-col gap-3 p-4 sm:hidden">
      <div>
        <p class="text-[15px] font-medium text-fg">{{ market }}</p>
        <p class="text-[13px] text-fg-2">{{ summary }}</p>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <RhButton class="justify-center" @click="unfolded = true">
          {{ $t("research.keywords.form.change") }}
        </RhButton>
        <RhButton
          variant="secondary"
          class="justify-center"
          @click="
            unfolded = true;
            emit('reset');
          "
        >
          {{ $t("research.keywords.form.new") }}
        </RhButton>
      </div>
    </div>

    <form
      class="flex flex-col gap-5 p-4 sm:p-5"
      :class="folded ? 'max-sm:hidden' : ''"
      @submit.prevent="submit"
    >
      <!-- A disabled default button keeps Enter from submitting. -->
      <AppCapabilityGate capability="project.spend">
        <template #locked><button type="submit" disabled hidden /></template>
      </AppCapabilityGate>
      <div class="grid gap-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <div>
          <div class="mb-1.5 flex justify-between gap-2 text-[13px]">
            <label for="research-seeds" class="font-medium text-fg-2">{{
              $t("research.keywords.form.seeds")
            }}</label>
            <span :class="tooMany ? 'text-red' : 'text-fg-3'">{{
              $t("research.keywords.form.seedCount", {
                count: terms.length,
                max: MAX_RESEARCH_SEEDS,
              })
            }}</span>
          </div>
          <textarea
            id="research-seeds"
            :value="form.seeds"
            rows="3"
            :placeholder="$t('research.keywords.form.seedPlaceholder')"
            :aria-invalid="tooMany"
            class="w-full rounded-md border border-line bg-field px-3 py-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring"
            @input="set('seeds', ($event.target as HTMLTextAreaElement).value)"
          />
          <p class="mt-1.5 text-[12.5px] text-fg-3">
            {{ $t("research.keywords.form.seedHint") }}
          </p>
        </div>

        <div class="flex min-w-0 flex-col gap-4">
          <AppSerpLocationPicker
            layout="row"
            language-first
            :region-label="$t('research.keywords.form.region')"
            :region-hint="$t('research.keywords.form.optional')"
            :location-code="form.locationCode"
            :language-code="form.languageCode"
            @update:location-code="
              (code: number | null) => set('locationCode', code)
            "
            @update:language-code="
              (code: string | null) => set('languageCode', code)
            "
          />
          <div class="flex flex-wrap gap-x-7 gap-y-4">
            <div>
              <p class="mb-1.5 text-[13px] font-medium text-fg-2">
                {{ $t("research.keywords.form.limit") }}
              </p>
              <RhSegmented
                :model-value="String(form.limit)"
                :options="limits"
                :label="$t('research.keywords.form.limit')"
                @update:model-value="
                  (value: string) =>
                    set('limit', Number(value) as KeywordResearchLimit)
                "
              />
            </div>
            <div class="max-w-full overflow-x-auto">
              <p class="mb-1.5 text-[13px] font-medium text-fg-2">
                {{ $t("research.keywords.form.source") }}
              </p>
              <RhSegmented
                :model-value="form.source"
                :options="sources"
                :label="$t('research.keywords.form.source')"
                @update:model-value="
                  (value: string) =>
                    set('source', value as KeywordResearchSource)
                "
              />
            </div>
          </div>
        </div>
      </div>

      <div
        class="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-4"
      >
        <label class="flex items-center gap-2 text-[13.5px] text-fg">
          <input
            type="checkbox"
            class="size-4 accent-fg"
            :checked="form.clickstream"
            @change="
              set('clickstream', ($event.target as HTMLInputElement).checked)
            "
          />
          {{ $t("research.keywords.form.clickstream") }}
        </label>
        <label class="flex items-center gap-2 text-[13.5px] text-fg">
          <input
            type="checkbox"
            class="size-4 accent-fg"
            :checked="form.groupVariants"
            @change="
              set('groupVariants', ($event.target as HTMLInputElement).checked)
            "
          />
          {{ $t("research.keywords.form.groupVariants") }}
        </label>
        <AppCapabilityGate
          capability="project.spend"
          :label="$t('research.keywords.form.search')"
          class="ml-auto max-sm:w-full max-sm:justify-center"
          ><RhButton
            class="ml-auto h-10! px-5! max-sm:w-full max-sm:justify-center"
            :disabled="!canSearch"
            data-search
            @click="submit"
          >
            <Icon name="lucide:search" class="size-4" aria-hidden="true" />
            {{ $t("research.keywords.form.search") }}
          </RhButton></AppCapabilityGate
        >
      </div>
      <slot />
    </form>
  </RhCard>
</template>
