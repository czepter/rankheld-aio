<script setup lang="ts">
import type { RecommendationsResponse } from "~~/shared/types/recommendations";
import { sectionState } from "~/utils/section-state";
import { formatDayMonthTime, formatDayMonth } from "~/utils/recommendations";

definePageMeta({ middleware: "auth", layout: "app", title: "Maßnahmen" });

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const projectId = route.params.project as string;

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

/* Only its own route: what the page shows is computed overnight. */
const { data, error, status, refresh } = await useAsyncData(
  `recommendations:${projectId}`,
  () =>
    $fetch<RecommendationsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/recommendations`,
      fetchOptions,
    ),
);

if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, message: "Project not found" });
}

useHead({ title: () => t("recommendations.title") });

const state = computed(() => sectionState(status.value, data.value));
const response = computed(() => (state.value === "ready" ? data.value : null));

const number = (value: number) =>
  new Intl.NumberFormat(locale.value).format(value);

const asOf = computed(() => {
  const current = response.value;
  if (!current?.computedAt) return null;
  const date = formatDayMonthTime(current.computedAt, locale.value);
  return current.window
    ? t("recommendations.asOf", {
        date,
        end: formatDayMonth(current.window.endDate, locale.value),
      })
    : t("recommendations.asOfOnly", { date });
});

/* The first card starts open; a click on any header overrides that. */
const toggled = ref<Record<string, boolean>>({});
const isOpen = (id: string, index: number) => toggled.value[id] ?? index === 0;
const toggle = (id: string, index: number) => {
  toggled.value = { ...toggled.value, [id]: !isOpen(id, index) };
};

const tidyOpen = ref(false);
const tidyId = useId();
</script>

<template>
  <div class="px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader
      :title="t('recommendations.title')"
      :description="t('recommendations.description')"
    >
      <template v-if="asOf" #actions>
        <span class="text-[13.5px] text-fg-3">{{ asOf }}</span>
      </template>
    </RhPageHeader>

    <RhCard
      v-if="state === 'loading'"
      class="mt-8"
      data-section-state="loading"
    >
      <p class="text-sm text-fg-2">{{ t("recommendations.loading") }}</p>
    </RhCard>

    <RhCard
      v-else-if="state === 'failed'"
      class="mt-8"
      data-section-state="failed"
    >
      <p class="text-sm text-fg-2">{{ t("recommendations.failed") }}</p>
      <RhButton class="mt-3" variant="secondary" @click="refresh()">
        {{ t("recommendations.retry") }}
      </RhButton>
    </RhCard>

    <RhCard v-else-if="response && response.computedAt === null" class="mt-8">
      <h2 class="text-[15px] font-medium text-fg">
        {{ t("recommendations.firstRun.title") }}
      </h2>
      <p class="mt-1.5 text-sm text-fg-2">
        {{ t("recommendations.firstRun.detail") }}
      </p>
    </RhCard>

    <template v-else-if="response">
      <section class="mt-8" aria-labelledby="rec-fix">
        <div class="flex flex-wrap items-baseline gap-x-3 pb-1.5">
          <h2 id="rec-fix" class="text-[17px] font-medium text-fg">
            {{ t("recommendations.sections.fix.title") }}
          </h2>
          <p
            v-if="response.rules.fix.length > 0"
            class="text-[13.5px] text-fg-2"
          >
            {{
              t("recommendations.sections.fix.subtitle", {
                count: number(response.rules.fix.length),
              })
            }}
          </p>
        </div>
        <ul v-if="response.rules.fix.length > 0">
          <AppRecommendationRuleRow
            v-for="rule in response.rules.fix"
            :key="rule.key"
            :rule="rule"
            :project-id="projectId"
          />
        </ul>
        <p v-else class="py-3 text-[15px] text-fg-2">
          {{ t("recommendations.empty") }}
        </p>
      </section>

      <section class="mt-10" aria-labelledby="rec-cards">
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 pb-1.5">
          <h2 id="rec-cards" class="text-[17px] font-medium text-fg">
            {{ t("recommendations.sections.cards.title") }}
          </h2>
          <p v-if="response.cards.length > 0" class="text-[13.5px] text-fg-2">
            {{
              t("recommendations.sections.cards.subtitle", {
                count: number(response.cards.length),
              })
            }}
          </p>
          <NuxtLink
            v-if="response.hasSearchConsole"
            :to="
              localePath(`/project/${projectId}/search-console/opportunities`)
            "
            class="rh-link ml-auto text-[13.5px]"
          >
            {{ t("recommendations.sections.cards.allQueries") }}
          </NuxtLink>
        </div>

        <RhCard v-if="!response.hasSearchConsole" class="mt-3">
          <h3 class="text-[15px] font-medium text-fg">
            {{ t("recommendations.noSearchConsole.title") }}
          </h3>
          <p class="mt-1.5 max-w-[640px] text-sm text-fg-2">
            {{ t("recommendations.noSearchConsole.detail") }}
          </p>
          <RhButton
            class="mt-3"
            variant="secondary"
            :to="localePath(`/project/${projectId}/settings`)"
          >
            {{ t("recommendations.noSearchConsole.action") }}
          </RhButton>
        </RhCard>
        <p
          v-else-if="response.cards.length === 0"
          class="py-3 text-[15px] text-fg-2"
        >
          {{ t("recommendations.empty") }}
        </p>
        <AppRecommendationCard
          v-for="(card, index) in response.cards"
          :key="card.id"
          :card="card"
          :project-id="projectId"
          :open="isOpen(card.id, index)"
          @toggle="toggle(card.id, index)"
          @tracked="refresh()"
        />
      </section>

      <section class="mt-10" aria-labelledby="rec-done">
        <div class="flex flex-wrap items-baseline gap-x-3 pb-1.5">
          <h2 id="rec-done" class="text-[17px] font-medium text-fg">
            {{ t("recommendations.sections.done.title") }}
          </h2>
          <p class="text-[13.5px] text-fg-2">
            {{ t("recommendations.sections.done.subtitle") }}
          </p>
        </div>
        <ul v-if="response.done.length > 0">
          <AppRecommendationDoneRow
            v-for="item in response.done"
            :key="item.id"
            :item="item"
          />
        </ul>
        <p v-else class="py-3 text-[15px] text-fg-2">
          {{ t("recommendations.emptyDone") }}
        </p>
      </section>

      <section class="mt-9" aria-labelledby="rec-tidy">
        <div class="flex flex-wrap items-baseline gap-x-3 pb-1.5">
          <h2 id="rec-tidy" class="text-[17px] font-medium text-fg">
            {{ t("recommendations.sections.tidy.title") }}
          </h2>
          <p
            v-if="response.rules.tidy.length > 0"
            class="text-[13.5px] text-fg-2"
          >
            {{
              t("recommendations.sections.tidy.subtitle", {
                count: number(response.rules.tidy.length),
              })
            }}
          </p>
          <button
            v-if="response.rules.tidy.length > 0"
            type="button"
            class="rh-link ml-auto cursor-pointer text-[13.5px]"
            :aria-expanded="tidyOpen"
            :aria-controls="tidyId"
            @click="tidyOpen = !tidyOpen"
          >
            {{
              tidyOpen
                ? t("recommendations.sections.tidy.hide")
                : t("recommendations.sections.tidy.show")
            }}
          </button>
        </div>
        <ul v-if="tidyOpen && response.rules.tidy.length > 0" :id="tidyId">
          <AppRecommendationRuleRow
            v-for="rule in response.rules.tidy"
            :key="rule.key"
            :rule="rule"
            :project-id="projectId"
          />
        </ul>
        <p
          v-else-if="response.rules.tidy.length === 0"
          class="py-3 text-[15px] text-fg-2"
        >
          {{ t("recommendations.empty") }}
        </p>
      </section>
    </template>
  </div>
</template>
