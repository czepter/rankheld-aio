<script setup lang="ts">
import type { ShareView } from "~~/shared/types/share";

/* The "Teilen" button of a page header and its dialog. Owner only. */
defineProps<{
  projectId: string;
  view: ShareView;
  /** Tracked keyword or group; left out for the overview. */
  targetId?: string;
}>();

const open = ref(false);
useReturnFocus(open);
</script>

<template>
  <AppCapabilityGate
    capability="share.manage"
    :label="$t('sharing.button')"
    :project-id="projectId"
  >
    <RhButton variant="secondary" @click="open = true">
      <Icon name="lucide:share-2" class="size-4" aria-hidden="true" />
      {{ $t("sharing.button") }}
    </RhButton>
    <AppShareDialog
      v-model:open="open"
      :project-id="projectId"
      :view="view"
      :target-id="targetId"
    />
  </AppCapabilityGate>
</template>
