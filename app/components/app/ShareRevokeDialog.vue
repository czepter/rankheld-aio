<script setup lang="ts">
import { apiError } from "~/utils/analytics-ui";
import type { ShareLink } from "~~/shared/types/share";

/* The question before a link stops working, and the request behind it. */
const props = defineProps<{
  projectId: string;
  /** The link asked about; null while closed. */
  link: ShareLink | null;
  /** Says which link is meant. */
  lead: string;
}>();
const emit = defineEmits<{
  close: [];
  /** The link is gone, here or already before. */
  revoked: [cuid: string];
  closed: [event: Event];
}>();

const { t } = useI18n();

const pending = ref(false);
const error = ref("");
watch(
  () => props.link?.cuid,
  () => {
    error.value = "";
  },
);

async function confirm() {
  const cuid = props.link?.cuid;
  if (!cuid || pending.value) return;
  pending.value = true;
  error.value = "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/share-links/${encodeURIComponent(cuid)}`,
      { method: "DELETE" },
    );
  } catch (failure) {
    if (apiError(failure).status !== 404) {
      error.value = t("sharing.revokeFailed");
      pending.value = false;
      return;
    }
  }
  pending.value = false;
  emit("revoked", cuid);
  emit("close");
}
</script>

<template>
  <AppMemberRemoveDialog
    :open="link !== null"
    :title="t('sharing.revokeTitle')"
    :lead="lead"
    :rows="[{ icon: 'lucide:unlink', text: t('sharing.revokeConsequence') }]"
    :confirm-label="t('sharing.revoke')"
    :pending="pending"
    :error="error"
    @update:open="!$event && !pending && emit('close')"
    @confirm="confirm"
    @closed="emit('closed', $event)"
  />
</template>
