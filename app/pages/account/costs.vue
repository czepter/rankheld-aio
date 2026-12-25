<script setup lang="ts">
import type {
  AccountCostOverview,
  AccountProjectCost,
} from "~~/shared/utils/account-tracking";
import { accountCapText } from "~/utils/account-limit";
import { formatUtcDay } from "~~/shared/utils/money";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.costs.pageTitle",
});

const { t, locale } = useI18n();
const localePath = useLocalePath();
const { usd, count } = useMoney();

const {
  data: overview,
  error,
  refresh,
} = await useFetch<AccountCostOverview>("/api/account/tracking-costs", {
  key: "account-tracking-costs",
});

const projects = computed(() => overview.value?.projects ?? []);
/** False: the owner may not see amounts, so units are shown everywhere. */
const amounts = computed(() => overview.value?.amountsVisible ?? false);
const reached = computed(() =>
  projects.value.filter((project) => project.month.reached),
);

/* The owner's cap has one reason and one date on this page, decided by the
   server: the line above the table reads the same (`accountCapText`). */
const accountCap = computed(() => {
  const reason = overview.value?.accountSpend?.reason;
  return reason && reason.kind !== "planned"
    ? accountCapText(reason, t, locale.value)
    : null;
});

function limitText({ name, month }: AccountProjectCost) {
  /* An instance limit is not the project's, and its amount stays unnamed. */
  if (month.reachedScope === "instance_day") return t("cost.paused.day");
  if (month.reachedScope === "instance_month") return t("cost.paused.month");
  if (month.reachedScope === "account_month") {
    return t(
      month.accountTooSmall
        ? "cost.limit.tooSmallTitle"
        : "cost.limit.accountReachedTitle",
    );
  }
  return month.limitUsd === null
    ? t("account.costs.limitReachedHidden", { name })
    : t("account.costs.limitReached", { name, limit: usd(month.limitUsd) });
}

function reachedText(project: AccountProjectCost) {
  if (project.month.reachedScope === "account_month" && accountCap.value) {
    return accountCap.value.sentence;
  }
  const { endsOn } = project.month;
  return [
    limitText(project),
    endsOn
      ? t("account.costs.resume", {
          date: formatUtcDay(endsOn, locale.value),
        })
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/* A reached cap that waiting does not end is stopped by its size: pausing
   keywords frees nothing, only whoever may change the limit can help. */
const needsAdmin = ({ month }: AccountProjectCost) => {
  if (month.reachedScope !== "account_month") return false;
  if (accountCap.value) return accountCap.value.help;
  return month.accountTooSmall || !month.endsOn;
};

/* An instance limit reads the same for every project, so it shows once. */
const notices = computed(() => [
  ...new Map(
    reached.value.map((project) => [
      reachedText(project),
      {
        text: reachedText(project),
        help: needsAdmin(project),
        account: project.month.reachedScope === "account_month",
      },
    ]),
  ).values(),
]);

/** Without visible amounts the bar alone does not say whose limit it is. */
const limitName = ({ month }: AccountProjectCost) => {
  if (month.freeLimit !== "project") return null;
  return month.limitSource === "own"
    ? t("cost.project.ownLimit")
    : t("cost.project.defaultLimit");
};

const share = (project: AccountProjectCost) =>
  Math.min(100, project.month.limitUsedPercent ?? 0);

const TH = "px-3 py-3 text-left text-[13px] font-medium text-fg-2";
const TD = "border-t border-line-soft px-3 py-3 text-sm text-fg";
const NUM = `${TD} text-right tabular-nums whitespace-nowrap`;
</script>

<template>
  <AppAccountSettingsShell :title="t('account.costs.heading')">
    <div class="space-y-4">
      <div
        v-if="error"
        role="alert"
        class="flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm text-fg"
      >
        {{ t("account.costs.loadFailed") }}
        <RhButton variant="secondary" @click="refresh()">
          {{ t("cost.confirm.retry") }}
        </RhButton>
      </div>

      <div
        v-else-if="!overview"
        data-loading
        class="h-44 animate-pulse rounded-xl bg-raised"
      />

      <template v-else>
        <AppMeasurementQuotaLine :quota="overview.quota" class="text-sm" />
        <AppAccountSpendLine :spend="overview.accountSpend" class="text-sm" />

        <RhCard :title="t('account.costs.monthlyBudget')">
          <p v-if="!projects.length" class="mt-4 text-sm text-fg-2">
            {{ t("account.costs.empty") }}
          </p>
          <div v-else class="-mx-3 mt-3 overflow-x-auto">
            <table class="w-full min-w-[520px]">
              <thead>
                <tr>
                  <th :class="TH">{{ t("account.costs.project") }}</th>
                  <th :class="[TH, 'text-right']">
                    {{ t("account.costs.forecast") }}
                  </th>
                  <th :class="[TH, 'text-right']">
                    {{ t("account.costs.thisMonth") }}
                  </th>
                  <th :class="[TH, amounts ? 'text-right' : '']">
                    {{ t("account.costs.limit") }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="project in projects" :key="project.cuid">
                  <td :class="TD">
                    <NuxtLink
                      :to="
                        localePath(`/project/${project.cuid}/settings/costs`)
                      "
                      class="hover:underline"
                    >
                      {{ project.name }}
                    </NuxtLink>
                  </td>
                  <td :class="NUM">
                    {{
                      project.total
                        ? usd(project.total.typicalUsd)
                        : count(project.monthlyUnits)
                    }}
                  </td>
                  <td :class="NUM">
                    {{
                      amounts
                        ? usd(project.month.spentUsd)
                        : count(project.month.units)
                    }}
                  </td>
                  <td :class="[TD, amounts ? 'text-right' : '']">
                    <span
                      v-if="project.month.limitSource === 'none'"
                      :data-account-limit="
                        project.month.freeLimit === 'account' ? '' : undefined
                      "
                      class="text-fg-2"
                    >
                      {{
                        project.month.freeLimit === "account"
                          ? t("account.costs.accountLimitApplies")
                          : t("account.costs.noLimit")
                      }}
                      <span
                        v-if="
                          project.month.freeLimit === 'account' &&
                          project.month.reached
                        "
                        class="ml-2 rounded-full bg-red-bg px-2 py-0.5 text-xs text-red"
                      >
                        {{ t("account.costs.reached") }}
                      </span>
                    </span>
                    <template v-else-if="amounts">
                      <span class="tabular-nums">{{
                        usd(project.month.limitUsd)
                      }}</span>
                      <span
                        v-if="project.month.reached"
                        class="ml-2 rounded-full bg-red-bg px-2 py-0.5 text-xs text-red"
                      >
                        {{ t("account.costs.reached") }}
                      </span>
                      <span
                        v-else-if="project.month.limitSource === 'default'"
                        class="ml-1 text-fg-3"
                      >
                        {{ t("account.costs.standard") }}
                      </span>
                      <span
                        v-if="project.month.freeLimit === 'account'"
                        data-account-limit
                        class="block text-[13px] text-fg-2"
                      >
                        {{ t("account.costs.accountLimitApplies") }}
                      </span>
                    </template>
                    <span
                      v-else-if="project.month.freeLimit === 'account'"
                      data-account-limit
                      class="text-fg-2"
                    >
                      {{ t("account.costs.accountLimitApplies") }}
                      <span
                        v-if="project.month.reached"
                        class="ml-2 rounded-full bg-red-bg px-2 py-0.5 text-xs text-red"
                      >
                        {{ t("account.costs.reached") }}
                      </span>
                    </span>
                    <span v-else class="flex items-center gap-2.5">
                      <span
                        class="block h-1.5 min-w-20 flex-1 overflow-hidden rounded-full bg-track"
                        aria-hidden="true"
                      >
                        <span
                          class="block h-full rounded-full"
                          :class="project.month.reached ? 'bg-red' : 'bg-blue'"
                          :style="{
                            width: `${project.month.reached ? 100 : share(project)}%`,
                          }"
                        />
                      </span>
                      <span class="text-[13px] whitespace-nowrap text-fg-2">
                        {{
                          project.month.reached
                            ? t("account.costs.reached")
                            : `${share(project)} %`
                        }}
                      </span>
                      <span
                        v-if="limitName(project)"
                        class="text-[13px] whitespace-nowrap text-fg-2"
                      >
                        {{ limitName(project) }}
                      </span>
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div
            v-if="amounts && overview.total"
            class="mt-4 border-t border-line pt-4"
          >
            <p class="mb-2.5 text-[14.5px] font-medium text-fg">
              {{ t("account.costs.planned") }}
            </p>
            <AppPlannedBudgetForm
              :budget-usd="overview.budgetUsd"
              :forecast-usd="overview.total.typicalUsd"
              @saved="refresh()"
            />
          </div>
        </RhCard>

        <div
          v-if="overview.overBudget"
          role="status"
          class="flex items-start gap-2.5 rounded-md bg-amber-bg px-3.5 py-3 text-[13.5px] text-fg-2"
        >
          <Icon
            name="lucide:info"
            class="mt-0.5 size-4 shrink-0 text-amber"
            aria-hidden="true"
          />
          {{ t("account.costs.overBudget") }}
        </div>

        <div
          v-for="notice in notices"
          :key="notice.text"
          role="alert"
          class="flex items-start gap-2.5 rounded-md bg-amber-bg px-3.5 py-3 text-[13.5px] text-fg-2"
        >
          <Icon
            name="lucide:info"
            class="mt-0.5 size-4 shrink-0 text-amber"
            aria-hidden="true"
          />
          <div>
            {{ notice.text }}
            <div v-if="notice.help" class="mt-2">
              <AppAiVisibilityLimitHelp
                :limit="notice.account ? 'account' : undefined"
              />
            </div>
          </div>
        </div>
      </template>
    </div>
  </AppAccountSettingsShell>
</template>
