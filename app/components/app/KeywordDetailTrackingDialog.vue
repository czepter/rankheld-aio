<script setup lang="ts">
import type {
  KeywordRankingDetail,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import {
  formatUsdEstimate,
  type ShownBulkCostEstimate,
} from "~~/shared/utils/serp-cost-estimate";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "~/components/ui/sheet";
import {
  budgetExceededFromError,
  isBudgetRefusal,
  type BudgetExceeded,
} from "~/utils/account-tracking";
import type { BulkChange } from "~/utils/bulk-change";
import {
  draftPatch,
  isDraftDirty,
  trackingCost,
  type TrackingDraft,
} from "~/utils/keyword-tracking-draft";

/* Tracking settings of one keyword, as a drawer. Edits stay a draft until
   "Speichern" sends them in one request; closing throws the draft away. */
const props = defineProps<{
  projectId: string;
  detail: KeywordRankingDetail;
  groups: Array<{ id: string; name: string }>;
  pages: Array<{ id: string; url: string }>;
  snapshot: SerpSnapshot | null;
  /** Name of the country of the keyword, when the country list knows it. */
  countryName: string | null;
  optionsFailed: boolean;
}>();

const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ changed: []; "retry-options": [] }>();
useReturnFocus(open);

const { t, locale } = useI18n();

const draft = ref<TrackingDraft>({});
const saving = ref(false);
const failed = ref(false);
const budgetBlock = ref<BudgetExceeded | null>(null);
/* A budget refusal without figures: the owner may not see amounts. */
const budgetBlockHidden = ref(false);
/* A change that raises the monthly cost, waiting in the confirm bar. */
const pending = ref<BulkChange | null>(null);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    draft.value = {};
    saving.value = false;
    failed.value = false;
    budgetBlock.value = null;
    budgetBlockHidden.value = false;
    pending.value = null;
  },
  { immediate: true },
);

const patch = computed(() =>
  draftPatch(props.detail, draft.value, props.pages),
);
const dirty = computed(() => isDraftDirty(patch.value));
/* A price never outlives the change it was asked for. */
watch(
  () => JSON.stringify(patch.value),
  () => {
    pending.value = null;
  },
);

// What the cadences cost for this one keyword. The prices do not depend on
// the draft; the draft only names the change the budget is checked for.
const estimateBody = computed(() =>
  open.value
    ? {
        action: "bulk",
        ids: [props.detail.id],
        ...(patch.value.active !== undefined
          ? { active: patch.value.active }
          : {}),
        ...(patch.value.fetchFrequency
          ? { fetchFrequency: patch.value.fetchFrequency }
          : {}),
      }
    : null,
);
const { estimate } = useSerpCostEstimate<ShownBulkCostEstimate>(
  props.projectId,
  estimateBody,
);
const cost = computed(() =>
  trackingCost(props.detail, draft.value, estimate.value),
);
const usd = (value: number) => formatUsdEstimate(value, locale.value);
const overBudget = computed(() => estimate.value?.budget?.exceeds === true);

const sendPatch = () =>
  $fetch(
    `/api/projects/${encodeURIComponent(props.projectId)}/tracked-keywords/${encodeURIComponent(props.detail.id)}`,
    { method: "PATCH", body: patch.value },
  );

function finish() {
  emit("changed");
  open.value = false;
}

function save() {
  if (saving.value || !dirty.value || overBudget.value) return;
  const { active, fetchFrequency } = patch.value;
  /* Reactivating or another frequency can cost more: that step decides, and
     runs at once when it does not. */
  if (active !== false && (active || fetchFrequency)) {
    failed.value = false;
    pending.value = {
      ids: [props.detail.id],
      ...(active ? { active } : {}),
      ...(fetchFrequency ? { fetchFrequency } : {}),
    };
    return;
  }
  return write();
}

async function write() {
  saving.value = true;
  failed.value = false;
  budgetBlock.value = null;
  budgetBlockHidden.value = false;
  try {
    await sendPatch();
    finish();
  } catch (error) {
    const exceeded = budgetExceededFromError(error);
    if (exceeded) budgetBlock.value = exceeded;
    else if (isBudgetRefusal(error)) budgetBlockHidden.value = true;
    else failed.value = true;
  } finally {
    saving.value = false;
  }
}

function discard() {
  open.value = false;
}

const languageName = computed(() => {
  const code = props.detail.languageCode;
  try {
    return (
      new Intl.DisplayNames(locale.value, { type: "language" }).of(code) ?? code
    );
  } catch {
    return code;
  }
});
const placeLine = computed(() =>
  [
    t(
      props.detail.device === "mobile"
        ? "serp.device.mobile"
        : "serp.device.desktop",
    ),
    props.countryName ?? String(props.detail.locationCode),
    languageName.value,
  ].join(" · "),
);
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      :close-label="$t('detail.common.close')"
      class="w-full max-w-full gap-0 border-line bg-overlay p-0 text-fg sm:max-w-[500px]"
    >
      <div class="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-7">
        <header class="pr-8">
          <p class="text-xs text-fg-2">
            {{ $t("serp.detail.tracking.eyebrow") }}
          </p>
          <SheetTitle
            class="mt-1 font-serif text-2xl font-normal break-words text-fg"
          >
            {{ detail.keyword }}
          </SheetTitle>
          <SheetDescription
            class="mt-1.5 flex items-center gap-1.5 text-[13px] text-fg-2"
          >
            <Icon
              name="lucide:globe"
              class="size-3.5 shrink-0"
              aria-hidden="true"
            />
            {{ placeLine }}
          </SheetDescription>
        </header>

        <AppKeywordTrackingPanel
          v-model:draft="draft"
          class="mt-6"
          :detail="detail"
          :groups="groups"
          :pages="pages"
          :snapshot="snapshot"
          :estimate="estimate"
          :options-failed="optionsFailed"
          @retry-options="emit('retry-options')"
        />
      </div>

      <footer
        class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line bg-overlay px-5 py-4 sm:px-7"
      >
        <div class="min-w-0 flex-1 basis-48 text-[13px]" aria-live="polite">
          <AppBudgetExceededNotice
            v-if="estimate?.budget?.exceeds"
            :limit-usd="estimate.budget.limitUsd"
            :forecast-after-usd="estimate.budget.forecastAfterUsd"
          />
          <AppBudgetExceededNotice
            v-else-if="budgetBlock"
            :limit-usd="budgetBlock.limitUsd"
            :forecast-after-usd="budgetBlock.forecastAfterUsd"
          />
          <p v-else-if="budgetBlockHidden" role="alert" class="text-red">
            {{ $t("cost.add.overBudgetHidden") }}
          </p>
          <p v-else-if="failed" class="text-red">
            {{ $t("serp.detail.tracking.saveFailed") }}
          </p>
          <p v-else-if="cost.kind === 'units'" class="text-fg-2">
            {{ $t("costEstimate.forecastUnits", { count: cost.units }) }}
          </p>
          <p v-else-if="cost.kind === 'paused'" class="text-fg-2">
            {{ $t("serp.detail.tracking.costPaused") }}
            <span v-if="cost.was !== null">
              ·
              {{
                $t("serp.detail.tracking.costWas", { amount: usd(cost.was) })
              }}
            </span>
          </p>
          <p v-else-if="cost.kind === 'active'" class="text-fg-2">
            <i18n-t keypath="serp.detail.tracking.costActive" scope="global">
              <template #typical>
                <b class="font-semibold text-fg">{{ usd(cost.typical) }}</b>
              </template>
              <template #worst>{{ usd(cost.worstCase) }}</template>
            </i18n-t>
            <span v-if="cost.was !== null">
              ·
              {{
                $t("serp.detail.tracking.costWasShort", {
                  amount: usd(cost.was),
                })
              }}
            </span>
          </p>
        </div>
        <AppKeywordBulkConfirm
          v-if="pending"
          :key="JSON.stringify(pending)"
          class="w-full"
          :project-id="projectId"
          :change="pending"
          :rows="[detail]"
          :apply="sendPatch"
          @done="finish"
          @closed="pending = null"
        />
        <div v-else class="flex gap-2">
          <RhButton :disabled="saving || !dirty || overBudget" @click="save">
            <Icon
              :name="failed ? 'lucide:refresh-cw' : 'lucide:check'"
              class="size-4"
              aria-hidden="true"
            />
            {{
              saving
                ? $t("serp.detail.tracking.saving")
                : failed
                  ? $t("serp.detail.tracking.saveRetry")
                  : $t("serp.detail.tracking.save")
            }}
          </RhButton>
          <RhButton variant="secondary" @click="discard">
            {{
              failed
                ? $t("serp.detail.tracking.discard")
                : $t("detail.common.cancel")
            }}
          </RhButton>
        </div>
      </footer>
    </SheetContent>
  </Sheet>
</template>
