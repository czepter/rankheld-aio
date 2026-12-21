<script setup lang="ts">
/* The "Notiz" button of a detail page header and its create dialog. */
defineProps<{
  projectId: string;
  keywords?: string[];
  pages?: string[];
  /** Preselects the note's day; today without it. */
  date?: string;
}>();

defineEmits<{ created: [] }>();

const open = ref(false);
useReturnFocus(open);
</script>

<template>
  <AppCapabilityGate capability="project.write" :label="$t('detail.notes.add')">
    <RhButton variant="secondary" @click="open = true">
      <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
      {{ $t("detail.notes.add") }}
    </RhButton>
  </AppCapabilityGate>
  <AppNoteCreateDialog
    v-model:open="open"
    :project-id="projectId"
    :default-keywords="keywords"
    :default-pages="pages"
    :default-date="date"
    @created="$emit('created')"
  />
</template>
