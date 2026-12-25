<script setup lang="ts">
/*
 * Creates an invitation. The answer carries the link exactly once: it lives
 * here until the next one or until the page is left.
 */
import { parseBudgetInput } from "~/utils/account-tracking";
import { copyTextToClipboard } from "~/utils/copy-to-clipboard";
import { MAX_MONTHLY_BUDGET_USD } from "~~/shared/utils/account-tracking";
import { MAX_WEEKLY_MEASUREMENTS } from "~~/shared/utils/measurement-quota";
import {
  INVITATION_SERP_DEPTH,
  SERP_DEPTH_CHOICES,
} from "~~/shared/utils/serp-depth";
import type { CreateAccountInvitationResponse } from "~~/shared/types/account-invitation";

const emit = defineEmits<{ created: [] }>();

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const id = useId();

const note = ref("");
const weekly = ref("70");
const budget = ref("1");
const depth = ref(String(INVITATION_SERP_DEPTH));
type Field = "note" | "weekly" | "budget";
const invalid = ref<Field[]>([]);
const saving = ref(false);
const link = ref("");
const copied = ref(false);
const copyFailed = ref(false);

const format = (value: number) =>
  new Intl.NumberFormat(locale.value).format(value);

async function create() {
  if (saving.value) return;
  const name = String(note.value).trim();
  const measurements = String(weekly.value).trim();
  const amount = parseBudgetInput(String(budget.value));
  const wrong: Field[] = [];
  if (!name || name.length > 200) wrong.push("note");
  if (
    !/^\d+$/.test(measurements) ||
    Number(measurements) > MAX_WEEKLY_MEASUREMENTS
  ) {
    wrong.push("weekly");
  }
  if (!amount.ok || amount.value === null) wrong.push("budget");
  invalid.value = wrong;
  if (wrong.length > 0 || !amount.ok) return;

  saving.value = true;
  try {
    const answer = await $fetch<CreateAccountInvitationResponse>(
      "/api/admin/invitations",
      {
        method: "POST",
        body: {
          note: name,
          weeklyMeasurements: Number(measurements),
          monthlySpendUsd: amount.value,
          serpDepth: Number(depth.value),
        },
      },
    );
    link.value = answer.url;
    copied.value = false;
    copyFailed.value = false;
    note.value = "";
    emit("created");
  } catch {
    $toast.error(t("admin.invitations.createFailed"));
  }
  saving.value = false;
}

async function copy() {
  try {
    await copyTextToClipboard(link.value);
    copied.value = true;
    copyFailed.value = false;
  } catch {
    copyFailed.value = true;
  }
}

const describedBy = (field: Field) =>
  invalid.value.includes(field) ? `${id}-${field}-error` : undefined;
</script>

<template>
  <RhCard :title="t('admin.invitations.newHeading')">
    <form class="mt-4 space-y-4" novalidate @submit.prevent="create">
      <div class="space-y-1.5">
        <label :for="`${id}-note`" class="block text-sm text-fg">
          {{ t("admin.invitations.note") }}
        </label>
        <Input
          :id="`${id}-note`"
          v-model="note"
          maxlength="200"
          autocomplete="off"
          class="max-sm:h-11"
          :aria-invalid="invalid.includes('note')"
          :aria-describedby="describedBy('note')"
        />
        <p
          v-if="invalid.includes('note')"
          :id="`${id}-note-error`"
          role="alert"
          class="text-sm text-destructive"
        >
          {{ t("admin.invitations.noteInvalid") }}
        </p>
      </div>
      <div class="grid gap-4 sm:grid-cols-3">
        <div class="space-y-1.5">
          <label :for="`${id}-weekly`" class="block text-sm text-fg">
            {{ t("admin.invitations.weekly") }}
          </label>
          <Input
            :id="`${id}-weekly`"
            v-model="weekly"
            inputmode="numeric"
            autocomplete="off"
            class="max-sm:h-11"
            :aria-invalid="invalid.includes('weekly')"
            :aria-describedby="describedBy('weekly')"
          />
          <p
            v-if="invalid.includes('weekly')"
            :id="`${id}-weekly-error`"
            role="alert"
            class="text-sm text-destructive"
          >
            {{
              t("admin.invitations.weeklyInvalid", {
                max: format(MAX_WEEKLY_MEASUREMENTS),
              })
            }}
          </p>
        </div>
        <div class="space-y-1.5">
          <label :for="`${id}-budget`" class="block text-sm text-fg">
            {{ t("admin.invitations.budget") }}
          </label>
          <Input
            :id="`${id}-budget`"
            v-model="budget"
            inputmode="decimal"
            autocomplete="off"
            class="max-sm:h-11"
            :aria-invalid="invalid.includes('budget')"
            :aria-describedby="describedBy('budget')"
          />
          <p
            v-if="invalid.includes('budget')"
            :id="`${id}-budget-error`"
            role="alert"
            class="text-sm text-destructive"
          >
            {{
              t("admin.invitations.budgetInvalid", {
                max: format(MAX_MONTHLY_BUDGET_USD),
              })
            }}
          </p>
        </div>
        <div class="space-y-1.5">
          <label :for="`${id}-depth`" class="block text-sm text-fg">
            {{ t("admin.invitations.serpDepth") }}
          </label>
          <Select
            :model-value="depth"
            @update:model-value="depth = String($event)"
          >
            <SelectTrigger :id="`${id}-depth`" class="w-full max-sm:h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem
                v-for="choice in SERP_DEPTH_CHOICES"
                :key="choice"
                :value="String(choice)"
              >
                {{ t("admin.invitations.depth", { depth: choice }) }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <Button type="submit" class="max-sm:h-11 max-sm:w-full" :loading="saving">
        {{ t("admin.invitations.create") }}
      </Button>
    </form>

    <div v-if="link" class="mt-5 border-t border-line-soft pt-4">
      <label :for="`${id}-link`" class="block text-sm text-fg">
        {{ t("admin.invitations.link") }}
      </label>
      <div class="mt-1.5 flex flex-wrap gap-2">
        <div class="min-w-0 flex-[1_1_220px]">
          <Input
            :id="`${id}-link`"
            :model-value="link"
            readonly
            class="font-mono text-[12.5px] max-sm:h-11"
            :aria-describedby="`${id}-once`"
          />
        </div>
        <RhButton class="max-sm:h-11" @click="copy">
          <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
          {{
            t(copied ? "admin.invitations.copied" : "admin.invitations.copy")
          }}
        </RhButton>
      </div>
      <p :id="`${id}-once`" class="mt-2 text-[13px] text-amber">
        {{ t("admin.invitations.once") }}
      </p>
      <p class="sr-only" role="status">
        {{ copied ? t("admin.invitations.copiedStatus") : "" }}
      </p>
      <p v-if="copyFailed" class="mt-1 text-sm text-destructive" role="alert">
        {{ t("admin.invitations.copyFailed") }}
      </p>
    </div>
  </RhCard>
</template>
