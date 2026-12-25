<script setup lang="ts">
/* Where the project stands against its monthly limit. The figures are the ones
   `GET …/spend` answers, which the admin cost page counts the same way. */
import { computed } from "vue";

import { formatUtcDay } from "~~/shared/utils/money";
import type { AccountCostOverview } from "~~/shared/utils/account-tracking";
import type { ProjectSpend } from "~~/shared/types/spend";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "settingsNav.title",
});

const route = useRoute();
const projectId = route.params.project as string;
const { t, locale } = useI18n();
const { usd, count, units } = useMoney();

const { data: spend, error, refresh } = useProjectSpend(projectId);

/* The planned budget is the account's, and so is the forecast beside it. */
const { data: overview, refresh: refreshOverview } = useAsyncData(
  "account-cost-overview",
  () => $fetch<AccountCostOverview>("/api/account/tracking-costs"),
  {
    server: false,
    lazy: true,
    default: () => null as AccountCostOverview | null,
  },
);

const monthName = computed(() => {
  if (!spend.value) return "";
  return new Intl.DateTimeFormat(locale.value, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${spend.value.month}-01T00:00:00Z`));
});

/** Null while the owner may not see amounts: then only units are shown. */
const spent = computed(() => spend.value?.monthSpentUsd ?? null);
const limit = computed(() => spend.value?.monthLimitUsd ?? null);
const calls = computed(() =>
  (spend.value?.features ?? []).reduce((sum, row) => sum + row.calls, 0),
);
/* The server weighs the project's limit against the owner's account cap. */
const free = computed(() => spend.value?.monthFreeUsd ?? null);
const share = computed(() => {
  if (spent.value === null || limit.value === null) return null;
  return limit.value > 0
    ? Math.min(100, (spent.value / limit.value) * 100)
    : 100;
});
const ceiling = computed(() => spend.value?.adhocCeilingPercent ?? 100);

const featureLabel = (feature: string) => {
  const key = `cost.features.${feature}`;
  const label = t(key);
  return label === key ? feature : label;
};

type Notice = { title: string; text: string; help?: boolean };

const reached = computed<Notice | null>(() => {
  const now = spend.value;
  if (now?.state !== "reached") return null;
  const resume = now.limitEndsOn
    ? t("cost.project.resume", {
        date: formatUtcDay(now.limitEndsOn, locale.value),
      })
    : "";
  if (now.scope === "instance_day") {
    return { title: t("cost.limit.dayTitle"), text: resume };
  }
  if (now.scope === "instance_month") {
    return { title: t("cost.limit.instanceTitle"), text: resume };
  }
  if (now.scope === "account_month") {
    if (now.accountTooSmall) {
      return { title: t("cost.limit.tooSmallTitle"), text: "", help: true };
    }
    /* No date: the cap is stopped by its size, pausing keywords frees nothing. */
    return {
      title: t("cost.limit.accountReachedTitle"),
      text: resume,
      help: !resume,
    };
  }
  return { title: t("cost.project.reached"), text: resume };
});

/* While the project itself is stopped, planned rankings do not go on. */
const accountNote = computed(() => {
  const now = spend.value;
  if (!now?.accountFreeUsedUp || now.state === "reached") return null;
  return accountLimitText(
    { reached: false, resumesOn: now.accountFreeUsedUp.resumesOn },
    t,
    locale.value,
  );
});

const warning = computed(() => {
  if (spend.value?.state !== "warning") return null;
  if (spent.value === null || limit.value === null) {
    return t("cost.project.warningHidden");
  }
  return t("cost.project.warning", {
    percent: Math.floor((spent.value / limit.value) * 100),
    spent: usd(spent.value),
    limit: usd(limit.value),
  });
});

/* A daily limit adds the units of several days up, so they are not keywords
   any more. */
function scopeText(skip: ProjectSpend["skips"][number]) {
  const named = { count: count(skip.units) };
  if (skip.scope === "instance_day") {
    return skip.feature === "rank_tracking"
      ? t("cost.project.measurements", named, skip.units)
      : units(skip.units);
  }
  return skip.feature === "rank_tracking" || skip.feature === "search_volume"
    ? t("cost.project.keywords", named, skip.units)
    : units(skip.units);
}

/* Which limit counts. With amounts hidden the project's own is named, as no
   figure shows it. The server never tells a member about the owner's cap. */
const limitNote = computed(() => {
  const now = spend.value;
  if (now?.freeLimit === "account") {
    return t("account.costs.accountLimitApplies");
  }
  if (now?.freeLimit !== "project" || limit.value !== null) return null;
  return now.limitSource === "own"
    ? t("cost.project.ownLimit")
    : t("cost.project.defaultLimit");
});

const budget = computed(() =>
  spent.value !== null && overview.value?.total ? overview.value : null,
);

const TH = "px-2 py-3 text-left text-[13px] font-medium text-fg-2";
const TD = "border-t border-line-soft px-2 py-3 text-sm text-fg";
</script>

<template>
  <div>
    <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
      {{ t("cost.project.heading") }}
    </h2>
    <p class="mt-1.5 text-[15px] text-fg-2">{{ monthName }}</p>

    <div
      v-if="error"
      role="alert"
      class="mt-5 flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm text-fg"
    >
      {{ t("cost.project.loadFailed") }}
      <RhButton variant="secondary" @click="refresh()">
        {{ t("cost.confirm.retry") }}
      </RhButton>
    </div>

    <div
      v-else-if="!spend"
      data-loading
      class="mt-5 h-44 animate-pulse rounded-xl bg-raised"
    />

    <template v-else>
      <div
        v-if="reached"
        role="alert"
        class="mt-5 flex items-start gap-2.5 rounded-md bg-red-bg px-3.5 py-3 text-[13.5px] text-fg-2"
      >
        <Icon
          name="lucide:triangle-alert"
          class="mt-0.5 size-4 shrink-0 text-red"
          aria-hidden="true"
        />
        <span>
          <b class="font-medium text-fg">{{ reached.title }}</b>
          {{ reached.text }}
          <span v-if="reached.help" class="mt-2 block">
            <AppAiVisibilityLimitHelp />
          </span>
        </span>
      </div>
      <div
        v-else-if="warning"
        role="status"
        class="mt-5 flex items-start gap-2.5 rounded-md bg-amber-bg px-3.5 py-3 text-[13.5px] text-fg-2"
      >
        <Icon
          name="lucide:info"
          class="mt-0.5 size-4 shrink-0 text-amber"
          aria-hidden="true"
        />
        {{ warning }}
      </div>
      <div
        v-if="accountNote"
        role="status"
        data-account-note
        class="mt-5 flex items-start gap-2.5 rounded-md bg-amber-bg px-3.5 py-3 text-[13.5px] text-fg-2"
      >
        <Icon
          name="lucide:info"
          class="mt-0.5 size-4 shrink-0 text-amber"
          aria-hidden="true"
        />
        <span>
          <b class="font-medium text-fg">{{ accountNote.title }}</b>
          {{ accountNote.text }}
        </span>
      </div>

      <RhCard class="mt-4">
        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <template v-if="spent !== null">
            <span class="text-[28px] font-medium text-fg">{{
              usd(spent)
            }}</span>
            <span v-if="limit !== null" class="text-[15px] text-fg-2">{{
              t("cost.project.of", { limit: usd(limit) })
            }}</span>
            <span v-if="free !== null" class="ml-auto text-sm text-fg-2">{{
              t("cost.project.free", { amount: usd(free) })
            }}</span>
          </template>
          <span v-else class="text-[28px] font-medium text-fg">{{
            units(calls)
          }}</span>
          <span
            v-if="limitNote"
            :data-account-limit="spend.freeLimit === 'account' ? '' : undefined"
            class="text-[15px] text-fg-2"
            >{{ limitNote }}</span
          >
        </div>

        <div v-if="share !== null" class="relative mt-3" aria-hidden="true">
          <span class="block h-1.5 overflow-hidden rounded-full bg-track">
            <span
              class="block h-full rounded-full"
              :class="reached ? 'bg-red' : 'bg-blue'"
              :style="{ width: `${share}%` }"
            />
          </span>
          <span
            v-if="ceiling < 100"
            data-ceiling
            class="absolute -top-1 h-3.5 w-px bg-fg-3"
            :style="{ left: `${ceiling}%` }"
          />
        </div>
      </RhCard>

      <AppProjectSpendHistory class="mt-7" :project-id="projectId" />

      <section v-if="spend.skips.length" class="mt-7">
        <h3 class="text-base font-medium text-fg">
          {{ t("cost.project.skipped") }}
        </h3>
        <div class="mt-3 rounded-xl bg-card px-3.5 shadow-card">
          <table class="w-full">
            <thead>
              <tr>
                <th :class="TH">{{ t("cost.project.feature") }}</th>
                <th :class="[TH, 'text-right']">
                  {{ t("cost.project.scope") }}
                </th>
                <th :class="[TH, 'text-right']">
                  {{ t("cost.project.since") }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="skip in spend.skips"
                :key="`${skip.feature}:${skip.scope}`"
              >
                <td :class="TD">{{ featureLabel(skip.feature) }}</td>
                <td :class="[TD, 'text-right']">{{ scopeText(skip) }}</td>
                <td :class="[TD, 'text-right tabular-nums']">
                  {{ formatUtcDay(skip.since, locale) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="budget" class="mt-7">
        <h3 class="text-base font-medium text-fg">
          {{ t("account.costs.planned") }}
        </h3>
        <RhCard class="mt-3">
          <AppPlannedBudgetForm
            :budget-usd="budget.budgetUsd"
            :forecast-usd="budget.total!.typicalUsd"
            @saved="refreshOverview()"
          />
        </RhCard>
      </section>
    </template>
  </div>
</template>
