<script setup lang="ts">
/* Shown while a cost limit stops the nightly measurements. */
import { computed } from "vue";

import { formatUtcDay } from "~~/shared/utils/money";

const props = defineProps<{ projectId: string }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const { data: spend } = useProjectSpend(props.projectId);

const notice = computed(() => {
  const now = spend.value;
  if (now?.state !== "reached") return null;
  const since = now.skips
    .filter((skip) => skip.feature === "rank_tracking")
    .map((skip) => skip.since)
    .sort()[0];
  const reason =
    now.scope === "instance_day"
      ? "day"
      : now.scope === "instance_month"
        ? "month"
        : now.scope === "account_month"
          ? "account"
          : "project";
  /* A cap too small for any task is not "used up": nothing was spent. */
  const tooSmall = reason === "account" && now.accountTooSmall;
  /* A reached cap that never ends by waiting is stopped by its size: pausing
     keywords frees nothing, so no advice here; the cost page names whom to ask. */
  const resume =
    !tooSmall && now.limitEndsOn
      ? t("cost.paused.resume", {
          date: formatUtcDay(now.limitEndsOn, locale.value),
        })
      : "";
  return {
    lead: since
      ? t("cost.paused.since", {
          date: new Intl.DateTimeFormat(locale.value, {
            day: "2-digit",
            month: "2-digit",
          }).format(new Date(since)),
        })
      : t("cost.paused.now"),
    text: [
      tooSmall ? t("cost.limit.tooSmallTitle") : t(`cost.paused.${reason}`),
      resume,
    ]
      .filter(Boolean)
      .join(" "),
  };
});
</script>

<template>
  <div
    v-if="notice"
    role="alert"
    data-serp-paused
    class="flex flex-wrap items-start gap-x-4 gap-y-1.5 rounded-md bg-red-bg px-3.5 py-3 text-[13.5px] text-fg-2"
  >
    <Icon
      name="lucide:triangle-alert"
      class="mt-0.5 size-4 shrink-0 text-red"
      aria-hidden="true"
    />
    <p class="min-w-0 flex-1">
      <b class="font-medium text-fg">{{ notice.lead }}</b>
      {{ notice.text }}
    </p>
    <NuxtLink
      :to="localePath(`/project/${projectId}/settings/costs`)"
      class="font-medium text-blue-ink underline underline-offset-2"
    >
      {{ t("cost.paused.open") }}
    </NuxtLink>
  </div>
</template>
