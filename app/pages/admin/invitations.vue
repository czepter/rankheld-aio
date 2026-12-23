<script setup lang="ts">
import type { AccountInvitationListResponse } from "~~/shared/types/account-invitation";

definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.invitations.title",
  description: "admin.invitations.description",
});

const { t } = useI18n();

/* The server render needs the session cookie, or this answers 401. */
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const { data, error, refresh } = await useAsyncData("admin-invitations", () =>
  $fetch<AccountInvitationListResponse>("/api/admin/invitations", { headers }),
);
</script>

<template>
  <div class="space-y-6">
    <header class="flex flex-col gap-1">
      <h1 class="text-3xl font-semibold">
        {{ t("admin.invitations.heading") }}
      </h1>
    </header>
    <AdminInviteOnlySwitch />
    <AdminInvitationCreate @created="refresh()" />
    <div
      v-if="error"
      role="alert"
      class="flex flex-wrap items-center gap-3 rounded-md bg-red-bg px-4 py-3 text-sm text-fg"
    >
      {{ t("admin.invitations.loadFailed") }}
      <RhButton variant="secondary" @click="refresh()">
        {{ t("admin.invitations.retry") }}
      </RhButton>
    </div>
    <AdminInvitationList
      v-else-if="data"
      :invitations="data.invitations"
      @changed="refresh()"
    />
    <p v-else role="status" class="text-sm text-fg-2">
      {{ t("admin.invitations.loading") }}
    </p>
  </div>
</template>
