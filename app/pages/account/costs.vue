<script setup lang="ts">
import type { AccountCostOverview } from "~~/shared/utils/account-tracking";
import { formatUsdEstimate } from "~~/shared/utils/serp-cost-estimate";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Cost settings",
});

const { $toast } = useNuxtApp();
const { t, locale } = useI18n();
const localePath = useLocalePath();

const { data: overview, refresh } = await useFetch<AccountCostOverview>(
  "/api/account/tracking-costs",
  { key: "account-tracking-costs" },
);

const usd = (value: number) => formatUsdEstimate(value, locale.value);

const budget = computed(() => overview.value?.budgetUsd ?? null);
const total = computed(() => overview.value?.total ?? null);
const projects = computed(() => overview.value?.projects ?? []);
const activeProjects = computed(
  () => projects.value.filter((project) => project.keywords > 0).length,
);
const overBudget = computed(() => overview.value?.overBudget ?? false);

const budgetPercent = computed(() =>
  budget.value !== null && budget.value > 0 && total.value
    ? Math.round((total.value.typicalUsd / budget.value) * 100)
    : null,
);
const headroomUsd = computed(() =>
  budget.value !== null && total.value
    ? budget.value - total.value.typicalUsd
    : null,
);

// Bars share the budget when there is one, else the total; over budget the
// total is the larger of the two, so no bar passes 100 %.
const meterWhole = computed(() =>
  Math.max(budget.value ?? 0, total.value?.typicalUsd ?? 0),
);
const meterWidth = (typicalUsd: number) =>
  `${(meterShare(typicalUsd, meterWhole.value) * 100).toFixed(1)}%`;

const pricesAsOf = computed(() => {
  const value = overview.value?.pricesAsOf;
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(locale.value, { dateStyle: "medium" }).format(
        date,
      );
});

const budgetInput = ref(budget.value === null ? "" : String(budget.value));
watch(budget, (value) => {
  budgetInput.value = value === null ? "" : String(value);
});
const budgetSaving = ref(false);
const budgetError = ref<string | null>(null);

async function saveBudget() {
  if (budgetSaving.value) return;
  const parsed = parseBudgetInput(budgetInput.value);
  if (!parsed.ok) {
    budgetError.value = t("account.costs.budgetInvalid");
    return;
  }
  budgetError.value = null;
  if (parsed.value === budget.value) return;
  budgetSaving.value = true;
  try {
    await $fetch("/api/account/tracking", {
      method: "PATCH",
      body: { monthlyBudgetUsd: parsed.value },
    });
    await Promise.all([refresh(), refreshNuxtData(ACCOUNT_TRACKING_KEY)]);
    $toast.success(t("account.costs.budgetSaved"));
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 400) {
      budgetError.value = t("account.costs.budgetInvalid");
    } else {
      $toast.error(t("account.costs.budgetSaveFailed"));
    }
  } finally {
    budgetSaving.value = false;
  }
}
</script>

<template>
  <AppAccountSettingsShell :title="$t('account.costs.heading')">
    <template #actions>
      <form
        class="flex flex-col items-start gap-1 sm:items-end"
        @submit.prevent="saveBudget"
      >
        <div class="flex items-center gap-2">
          <label for="account-budget" class="text-sm text-muted-foreground">
            {{ $t("account.costs.budget") }}
          </label>
          <Input
            id="account-budget"
            v-model="budgetInput"
            type="text"
            inputmode="decimal"
            class="w-24 text-right tabular-nums"
            :placeholder="$t('account.costs.budgetPlaceholder')"
            :aria-invalid="budgetError !== null"
            :disabled="budgetSaving"
            @blur="saveBudget"
          />
          <span class="text-sm text-muted-foreground">
            {{ $t("account.costs.budgetSuffix") }}
          </span>
        </div>
        <p v-if="budgetError" role="alert" class="text-xs text-destructive">
          {{ budgetError }}
        </p>
      </form>
    </template>

    <div v-if="overview && total" class="space-y-6">
      <Card>
        <CardContent
          class="grid gap-y-4 sm:grid-cols-4 sm:divide-x sm:divide-border"
        >
          <div class="sm:pr-4">
            <p class="text-xs text-muted-foreground">
              {{ $t("account.costs.typical") }}
            </p>
            <p
              class="mt-1 text-2xl font-semibold tabular-nums"
              :class="overBudget ? 'text-destructive' : ''"
            >
              {{ usd(total.typicalUsd) }}
            </p>
            <p v-if="budgetPercent !== null" class="mt-0.5 text-xs">
              {{ $t("account.costs.ofBudget", { percent: budgetPercent }) }}
            </p>
          </div>
          <div class="sm:px-4">
            <p class="text-xs text-muted-foreground">
              {{ $t("account.costs.worstCase") }}
            </p>
            <p class="mt-1 text-2xl font-semibold tabular-nums">
              {{ usd(total.worstCaseUsd) }}
            </p>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {{ $t("account.costs.worstCaseNote") }}
            </p>
          </div>
          <div class="sm:px-4">
            <p class="text-xs text-muted-foreground">
              {{ $t("account.costs.headroom") }}
            </p>
            <template v-if="headroomUsd === null">
              <p class="mt-1 text-2xl font-semibold text-muted-foreground">
                {{ $t("account.costs.noLimit") }}
              </p>
            </template>
            <template v-else-if="overBudget">
              <p
                class="mt-1 text-2xl font-semibold text-destructive tabular-nums"
              >
                {{ usd(-headroomUsd) }}
              </p>
              <p class="mt-0.5 text-xs text-destructive">
                {{ $t("account.costs.overBudget") }}
              </p>
            </template>
            <p v-else class="mt-1 text-2xl font-semibold tabular-nums">
              {{ usd(headroomUsd) }}
            </p>
          </div>
          <div class="sm:pl-4">
            <p class="text-xs text-muted-foreground">
              {{ $t("account.costs.keywords") }}
            </p>
            <p class="mt-1 text-2xl font-semibold tabular-nums">
              {{ overview.keywords }}
            </p>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {{
                $t(
                  "account.costs.inProjects",
                  { count: activeProjects },
                  activeProjects,
                )
              }}
            </p>
          </div>
        </CardContent>
      </Card>

      <section>
        <h2 class="mb-2 text-sm font-semibold">
          {{ $t("account.costs.byProject") }}
        </h2>
        <Card v-if="overview.keywords === 0">
          <CardContent class="py-6 text-sm text-muted-foreground">
            {{ $t("account.costs.empty") }}
          </CardContent>
        </Card>
        <Card v-else>
          <CardContent class="divide-y divide-border py-0">
            <NuxtLink
              v-for="project in projects"
              :key="project.cuid"
              :to="
                localePath(`/project/${project.cuid}/settings/serp-tracking`)
              "
              class="grid items-center gap-x-4 gap-y-2 py-3 hover:bg-secondary/40 sm:grid-cols-[minmax(0,1fr)_minmax(80px,200px)_90px]"
            >
              <div class="min-w-0">
                <p class="truncate text-sm font-medium">
                  {{ project.name }}
                  <span class="font-normal text-muted-foreground">
                    {{ project.domain }}
                  </span>
                </p>
                <p class="text-xs text-muted-foreground">
                  {{
                    $t(
                      "account.costs.projectKeywords",
                      { count: project.keywords },
                      project.keywords,
                    )
                  }}
                </p>
              </div>
              <div
                class="h-1.5 overflow-hidden rounded-full bg-secondary"
                role="presentation"
              >
                <div
                  class="h-full rounded-full"
                  :class="overBudget ? 'bg-destructive' : 'bg-primary'"
                  :style="{ width: meterWidth(project.total.typicalUsd) }"
                />
              </div>
              <p class="text-right text-sm font-medium tabular-nums">
                {{ usd(project.total.typicalUsd) }}
              </p>
            </NuxtLink>
          </CardContent>
        </Card>
      </section>

      <div class="space-y-1 text-xs text-muted-foreground">
        <p>{{ $t("account.costs.hint") }}</p>
        <p v-if="pricesAsOf">
          {{ $t("account.costs.pricesAsOf", { date: pricesAsOf }) }}
        </p>
      </div>
    </div>
    <p v-else class="text-sm text-muted-foreground">
      {{ $t("account.costs.loadFailed") }}
    </p>
  </AppAccountSettingsShell>
</template>
