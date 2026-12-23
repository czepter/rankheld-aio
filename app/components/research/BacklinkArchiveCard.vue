<script setup lang="ts">
/*
 * "Verlauf aufzeichnen": the recording of the project's own backlink figures.
 * Switching it on or up is confirmed with its price; down and off are free.
 */
import { computed, nextTick, ref, shallowRef, watch } from "vue";

import { usePaidAction } from "~/composables/usePaidAction";
import type { PaidEstimate } from "~/composables/usePaidAction";
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { dayLabel, failureOf, failureText } from "~/utils/backlinks-view";
import type {
  BacklinkArchiveEstimate,
  BacklinkArchiveStatus,
} from "~~/shared/types/backlinks";
import {
  BACKLINK_ARCHIVE_INTERVALS,
  BACKLINK_ARCHIVE_WEEKLY_DAYS,
} from "~~/shared/utils/backlink-archive";
import type { BacklinkArchiveInterval } from "~~/shared/utils/backlink-archive";

const props = defineProps<{
  projectId: string;
  status: BacklinkArchiveStatus;
}>();

const emit = defineEmits<{ changed: [] }>();

const { t, locale } = useI18n();
const money = useMoney();

const project = `/api/projects/${encodeURIComponent(props.projectId)}`;
const estimateUrl = `${project}/research/backlinks/estimate`;

const editing = ref(false);
const chosen = ref<BacklinkArchiveInterval>("weekly");
const busy = ref(false);
const error = ref<string | null>(null);
const choosing = computed(
  () => editing.value || props.status.interval === "off",
);

/* What each interval costs a month, as the server lets this reader see it. */
const monthly = ref<Record<string, BacklinkArchiveEstimate["monthly"]>>({});
async function readMonthly() {
  for (const interval of ["weekly", "daily"] as const) {
    try {
      const estimate = await $fetch<BacklinkArchiveEstimate>(estimateUrl, {
        method: "POST",
        body: { kind: "archive", interval },
      });
      monthly.value = { ...monthly.value, [interval]: estimate.monthly };
    } catch {
      /* The choice stays without its price; the confirm bar asks again. */
    }
  }
}
/* The estimate is refused without the right to spend. */
const { can } = useProjectCapabilities(() => props.projectId);
if (import.meta.client && can("project.spend")) void readMonthly();

const monthlyAmount = (interval: string) => {
  const price = monthly.value[interval];
  return price ? money.amount(price.expectedUsd, price.units) : null;
};
const perMonth = (interval: string) => {
  const amount = monthlyAmount(interval);
  return amount === null
    ? null
    : t("research.backlinks.archive.perMonth", { amount });
};

const nextDay = computed(() => {
  const { interval, snapshots } = props.status;
  const last = snapshots.findLast((row) => row.source === "scheduled")?.day;
  if (interval === "off" || !last) return null;
  const next = new Date(`${last}T00:00:00Z`);
  next.setUTCDate(
    next.getUTCDate() +
      (interval === "weekly" ? BACKLINK_ARCHIVE_WEEKLY_DAYS : 1),
  );
  const day = next.toISOString().slice(0, 10);
  return day < new Date().toISOString().slice(0, 10) ? null : day;
});

const summary = computed(() => {
  const { interval } = props.status;
  const price = perMonth(interval);
  return [
    `${t(`research.backlinks.archive.interval.${interval}`)}${price ? `, ${price}` : ""}.`,
    nextDay.value
      ? t("research.backlinks.archive.next", {
          date: dayLabel(nextDay.value, locale.value),
        })
      : null,
  ]
    .filter(Boolean)
    .join(" ");
});

/* A run that did not happen is a gap in the chart: say why. */
const missedRun = computed(() => {
  const run = props.status.lastRun;
  if (props.status.interval === "off" || !run) return null;
  if (run.state === "done" || run.state === "started") return null;
  return t(`research.backlinks.archive.missed.${run.state}`, {
    date: dayLabel(run.day, locale.value),
  });
});

const request = shallowRef<{ interval: BacklinkArchiveInterval } | null>(null);
let sentence: string | undefined;

async function remember(failure: unknown): Promise<never> {
  const text = failureText(await failureOf(failure));
  sentence = text ? t(text.key, text.params ?? {}) : undefined;
  throw failure;
}

const paid = usePaidAction<
  { interval: BacklinkArchiveInterval },
  BacklinkArchiveEstimate & PaidEstimate,
  unknown
>({
  projectId: props.projectId,
  input: () => request.value!,
  estimate: (input) => {
    sentence = undefined;
    return $fetch<BacklinkArchiveEstimate>(estimateUrl, {
      method: "POST",
      body: { kind: "archive", ...input },
    }).catch(remember);
  },
  run: (input, consent) => {
    sentence = undefined;
    return $fetch(`${project}/backlinks/archive`, {
      method: "PUT",
      body: { ...input, ...consent },
    }).catch(remember);
  },
  onDone: () => {
    editing.value = false;
    emit("changed");
  },
  errorText: () => sentence,
});

/* The one-off provider history, only when recording starts. */
const seed = computed(() => {
  const price = (paid.estimate as BacklinkArchiveEstimate | null)?.seed;
  return price && price.expectedUsd !== null && price.expectedUsd > 0
    ? money.usd(price.expectedUsd)
    : null;
});
const barText = computed(() => {
  const amount = monthlyAmount(chosen.value);
  if (amount === null) return undefined;
  return seed.value
    ? t("research.backlinks.archive.seedThen", {
        seed: seed.value,
        amount,
      })
    : t("research.backlinks.archive.then", { amount });
});
const confirmText = computed(() => {
  if (props.status.interval !== "off") {
    return t("research.backlinks.archive.raise");
  }
  const amount = monthlyAmount(chosen.value);
  if (seed.value && amount !== null) {
    return t("research.backlinks.archive.confirmForThen", {
      price: seed.value,
      amount,
    });
  }
  if (seed.value) {
    return t("research.backlinks.archive.confirmFor", { price: seed.value });
  }
  return amount === null
    ? t("research.backlinks.archive.turnOn")
    : t("research.backlinks.archive.turnOnFor", { amount });
});

async function setFree(interval: BacklinkArchiveInterval) {
  busy.value = true;
  error.value = null;
  try {
    await $fetch(`${project}/backlinks/archive`, {
      method: "PUT",
      body: { interval },
    });
    editing.value = false;
    emit("changed");
  } catch (failure) {
    const text = failureText(await failureOf(failure));
    error.value = t(
      text?.key ?? "research.backlinks.error.archive",
      text?.params ?? {},
    );
  } finally {
    busy.value = false;
  }
}

const RANK = { off: 0, weekly: 1, daily: 2 };

async function apply() {
  const interval = chosen.value;
  if (RANK[interval] <= RANK[props.status.interval]) {
    return setFree(interval);
  }
  request.value = { interval };
  await nextTick();
  await paid.open();
}

function edit() {
  chosen.value = props.status.interval;
  editing.value = true;
}

watch(chosen, () => paid.cancel());

const applyLabel = computed(() =>
  props.status.interval === "off"
    ? t("research.backlinks.archive.turnOn")
    : t("research.backlinks.archive.apply"),
);
</script>

<template>
  <RhCard>
    <h3 class="text-[15px] font-medium text-fg">
      {{ t("research.backlinks.archive.title") }}
    </h3>

    <template v-if="!choosing">
      <p class="mt-2 text-sm text-fg-2">{{ summary }}</p>
      <p v-if="missedRun" class="mt-2 text-sm text-red">{{ missedRun }}</p>
      <div class="mt-3 flex flex-wrap gap-2">
        <AppCapabilityGate
          capability="project.spend"
          :label="t('research.backlinks.archive.change')"
          ><RhButton variant="secondary" @click="edit">
            {{ t("research.backlinks.archive.change") }}
          </RhButton></AppCapabilityGate
        >
        <AppCapabilityGate capability="project.spend"
          ><RhButton
            variant="secondary"
            :disabled="busy"
            @click="setFree('off')"
          >
            {{ t("research.backlinks.archive.turnOff") }}
          </RhButton></AppCapabilityGate
        >
      </div>
    </template>

    <form v-else class="mt-3" @submit.prevent="apply">
      <AppReadOnlyFields capability="project.spend">
        <fieldset class="flex flex-col gap-0.5">
          <legend class="sr-only">
            {{ t("research.backlinks.archive.title") }}
          </legend>
          <label
            v-for="interval in BACKLINK_ARCHIVE_INTERVALS"
            :key="interval"
            class="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm text-fg has-checked:bg-card-2"
          >
            <input
              v-model="chosen"
              type="radio"
              name="backlink-archive"
              :value="interval"
              class="size-4 accent-blue"
            />
            <span class="flex-1">
              {{ t(`research.backlinks.archive.option.${interval}`) }}
            </span>
            <span v-if="perMonth(interval)" class="text-[13px] text-fg-3">
              {{ perMonth(interval) }}
            </span>
          </label>
        </fieldset>
        <div class="mt-3 flex flex-wrap gap-2">
          <AppCapabilityGate capability="project.spend"
            ><RhButton
              variant="secondary"
              :disabled="
                busy ||
                chosen === status.interval ||
                (!!paid.blocked && RANK[chosen] > RANK[status.interval])
              "
              @click="apply"
            >
              {{ applyLabel }}
            </RhButton></AppCapabilityGate
          >
          <RhButton
            v-if="status.interval !== 'off'"
            variant="secondary"
            @click="editing = false"
          >
            {{ t("cost.confirm.cancel") }}
          </RhButton>
        </div>
        <AppPaidActionConfirm
          class="mt-3"
          :action="paid"
          :title="
            status.interval === 'off'
              ? t('research.backlinks.archive.confirmTitle')
              : t('research.backlinks.archive.raiseTitle')
          "
          :subtitle="barText"
          :verb="t('research.backlinks.archive.verb')"
          :confirm-text="confirmText"
          :block-note="paid.blocked?.kind === 'accountMonth'"
        />
      </AppReadOnlyFields>
    </form>

    <p v-if="error" role="alert" class="mt-2 text-sm text-red">{{ error }}</p>
  </RhCard>
</template>
