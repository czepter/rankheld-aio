<script setup lang="ts">
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";

/* Tracking settings of one keyword. A write that fails says so, and the panel
   goes back to the saved values. */
const props = defineProps<{
  projectId: string;
  detail: KeywordRankingDetail;
  groups: Array<{ id: string; name: string }>;
  pages: Array<{ id: string; url: string }>;
  optionsFailed: boolean;
}>();

const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ changed: []; "retry-options": [] }>();
useReturnFocus(open);

const { t } = useI18n();
const failure = ref<string | null>(null);
/* Remounts the panel, so a select that was not saved shows the old value. */
const revision = ref(0);

watch(open, () => {
  failure.value = null;
});

async function onTrackingPatch(patch: Record<string, unknown>) {
  failure.value = null;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/tracked-keywords/${encodeURIComponent(props.detail.id)}`,
      { method: "PATCH", body: patch },
    );
    emit("changed");
  } catch {
    failure.value = t("detail.keyword.tracking.error");
    revision.value += 1;
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="max-h-[90vh] max-w-[min(28rem,calc(100vw-2rem))] grid-cols-1 overflow-y-auto"
    >
      <DialogHeader>
        <DialogTitle>{{ $t("serp.detail.trackingDialogTitle") }}</DialogTitle>
        <DialogDescription class="sr-only">
          {{ detail.keyword }}
        </DialogDescription>
      </DialogHeader>
      <p v-if="failure" role="alert" class="text-sm text-red">{{ failure }}</p>
      <AppDetailState
        v-if="optionsFailed"
        kind="error"
        :message="$t('detail.keyword.tracking.optionsError')"
        compact
        @retry="emit('retry-options')"
      />
      <AppKeywordTrackingPanel
        :key="revision"
        class="min-w-0"
        :detail="detail"
        :groups="groups"
        :pages="pages"
        @patch="onTrackingPatch"
      />
    </DialogContent>
  </Dialog>
</template>
