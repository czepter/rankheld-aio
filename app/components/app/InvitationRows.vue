<script setup lang="ts">
import type { OpenInvitation } from "~/utils/members";

/* The owner's open and expired invitations. */
defineProps<{
  invitations: OpenInvitation[];
  /** The invitation a request is running for. */
  busyCuid?: string | null;
}>();

const emit = defineEmits<{
  resend: [invitation: OpenInvitation];
  withdraw: [invitation: OpenInvitation];
}>();

const { t, locale } = useI18n();
const day = (iso: string) =>
  new Intl.DateTimeFormat(locale.value, {
    day: "2-digit",
    month: "2-digit",
  }).format(new Date(iso));

/* One confirm question open at a time. */
const asking = ref<string | null>(null);

function withdraw(invitation: OpenInvitation) {
  asking.value = null;
  emit("withdraw", invitation);
}
</script>

<template>
  <ul class="divide-y divide-line-soft" data-invitation-rows>
    <li
      v-for="invitation in invitations"
      :key="invitation.cuid"
      class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
      data-invitation-row
    >
      <div class="min-w-0 flex-1 basis-56">
        <p class="truncate text-[14.5px] text-fg">{{ invitation.email }}</p>
        <p class="text-[13px] text-fg-2">
          {{ t(`access.role.${invitation.role}`) }} ·
          {{ t("members.sentAt", { date: day(invitation.createdAt) }) }}
        </p>
      </div>

      <RhChip :tone="invitation.status === 'expired' ? 'warn' : 'neutral'">
        {{
          invitation.status === "expired"
            ? t("members.expired", { date: day(invitation.expiresAt) })
            : t(
                "members.open",
                { days: invitation.daysLeft },
                invitation.daysLeft,
              )
        }}
      </RhChip>

      <div class="flex items-center gap-1">
        <RhButton
          variant="secondary"
          class="max-sm:h-11"
          :disabled="busyCuid === invitation.cuid"
          :data-invitation-resend="invitation.email"
          :aria-label="t('members.resendFor', { email: invitation.email })"
          @click="emit('resend', invitation)"
        >
          {{ t("members.resend") }}
        </RhButton>

        <Popover
          v-if="invitation.status === 'pending'"
          :open="asking === invitation.cuid"
          @update:open="asking = $event ? invitation.cuid : null"
        >
          <PopoverTrigger as-child>
            <button
              type="button"
              class="flex size-9 cursor-pointer items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg max-sm:size-11"
              :aria-label="t('members.withdraw', { email: invitation.email })"
              :disabled="busyCuid === invitation.cuid"
            >
              <Icon name="lucide:x" class="size-4" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" class="w-72 text-[13.5px] text-fg">
            <p class="font-medium">{{ t("members.withdrawTitle") }}</p>
            <p class="mt-1 text-fg-2">{{ t("members.withdrawText") }}</p>
            <div class="mt-3 flex justify-end gap-2">
              <RhButton
                variant="secondary"
                class="max-sm:h-11"
                @click="asking = null"
              >
                {{ t("members.cancel") }}
              </RhButton>
              <RhButton class="max-sm:h-11" @click="withdraw(invitation)">
                {{ t("members.withdrawConfirm") }}
              </RhButton>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </li>
  </ul>
</template>
