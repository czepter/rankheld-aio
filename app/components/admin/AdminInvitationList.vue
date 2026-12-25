<script setup lang="ts">
/* Every invitation with its state, and the way to end an open one. */
import { apiError } from "~/utils/analytics-ui";
import type { AccountInvitation } from "~~/shared/types/account-invitation";

defineProps<{ invitations: AccountInvitation[] }>();
const emit = defineEmits<{ changed: [] }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();

const date = (value: string) =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: "medium" }).format(
    new Date(value),
  );
const limits = (invitation: AccountInvitation) =>
  t("admin.invitations.limits", {
    weekly: new Intl.NumberFormat(locale.value).format(
      invitation.weeklyMeasurements,
    ),
    budget: new Intl.NumberFormat(locale.value, {
      style: "currency",
      currency: "USD",
    }).format(invitation.monthlySpendUsd),
  });

/* What happened to it, or until when it can be used. */
function fate(invitation: AccountInvitation) {
  const [key, value] =
    invitation.status === "used"
      ? ["usedAt", invitation.usedAt!]
      : invitation.status === "revoked"
        ? ["revokedAt", invitation.revokedAt!]
        : [
            invitation.status === "expired" ? "expired" : "expires",
            invitation.expiresAt,
          ];
  return t(`admin.invitations.${key}`, { date: date(value) });
}

const revoking = ref<AccountInvitation | null>(null);
const pending = ref(false);
const failure = ref("");
const heading = ref<HTMLElement | null>(null);
/* The button that opened the dialog is gone after a revoke. */
let removed = false;

function ask(invitation: AccountInvitation) {
  removed = false;
  failure.value = "";
  revoking.value = invitation;
}

async function revoke() {
  if (!revoking.value || pending.value) return;
  pending.value = true;
  failure.value = "";
  try {
    await $fetch(
      `/api/admin/invitations/${encodeURIComponent(revoking.value.cuid)}/revoke`,
      { method: "POST" },
    );
    removed = true;
    revoking.value = null;
    emit("changed");
  } catch (error) {
    const used = apiError(error).code === "invitation_used";
    failure.value = t(
      used ? "admin.invitations.revokeUsed" : "admin.invitations.revokeFailed",
    );
    if (used) emit("changed");
  }
  pending.value = false;
}

function returnFocus(event: Event) {
  if (!removed) return;
  event.preventDefault();
  heading.value?.focus();
}
</script>

<template>
  <section class="rounded-xl bg-card px-[22px] py-5 shadow-card">
    <h2
      ref="heading"
      tabindex="-1"
      class="text-[15px] font-medium text-fg outline-none"
    >
      {{ t("admin.invitations.listHeading") }}
    </h2>
    <p v-if="invitations.length === 0" class="mt-3 text-sm text-fg-2">
      {{ t("admin.invitations.empty") }}
    </p>
    <ul v-else class="mt-2 divide-y divide-line-soft">
      <li
        v-for="invitation in invitations"
        :key="invitation.cuid"
        class="flex flex-col gap-2 py-3.5 wrap-anywhere sm:flex-row sm:items-center sm:gap-4"
      >
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span class="text-sm font-medium text-fg">
              {{ invitation.note }}
            </span>
            <span
              class="rounded-full bg-raised px-2 py-0.5 text-[12px] text-fg-2"
            >
              {{ t(`admin.invitations.status.${invitation.status}`) }}
            </span>
          </p>
          <p class="mt-1 text-[13px] text-fg-2">
            {{ limits(invitation) }}
            <template v-if="invitation.serpDepth !== null">
              ·
              {{
                t("admin.invitations.depth", { depth: invitation.serpDepth })
              }}
            </template>
          </p>
          <p class="text-[13px] text-fg-2">
            {{
              t("admin.invitations.created", {
                date: date(invitation.createdAt),
              })
            }}
            · {{ fate(invitation) }}
          </p>
          <p v-if="invitation.status === 'used'" class="text-[13px] text-fg-2">
            <NuxtLink
              v-if="invitation.account"
              :to="localePath(`/admin/users/${invitation.account.id}`)"
              class="rh-link"
            >
              {{ invitation.account.name }} ({{ invitation.account.email }})
            </NuxtLink>
            <template v-else>
              {{ t("admin.invitations.accountDeleted") }}
            </template>
          </p>
        </div>
        <RhButton
          v-if="invitation.status === 'open' || invitation.status === 'expired'"
          variant="secondary"
          class="self-start max-sm:h-11 sm:self-center"
          :aria-label="
            t('admin.invitations.revokeNamed', { note: invitation.note })
          "
          @click="ask(invitation)"
        >
          {{ t("admin.invitations.revoke") }}
        </RhButton>
      </li>
    </ul>

    <AppMemberRemoveDialog
      :open="revoking !== null"
      :title="t('admin.invitations.revokeTitle')"
      :lead="revoking?.note ?? ''"
      :rows="[
        {
          icon: 'lucide:unlink',
          text: t('admin.invitations.revokeConsequence'),
        },
      ]"
      :confirm-label="t('admin.invitations.revoke')"
      :pending="pending"
      :error="failure"
      @update:open="!$event && !pending && (revoking = null)"
      @confirm="revoke"
      @closed="returnFocus"
    />
  </section>
</template>
