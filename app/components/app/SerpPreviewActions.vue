<script setup lang="ts">
/* "Tracken", "Speichern", "Exportieren" for the keyword of a preview. */
import { ref, watch } from "vue";

const props = defineProps<{
  projectId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  /** The stored preview an export reads; null while there is none. */
  previewCuid: string | null;
}>();
const emit = defineEmits<{ saved: []; tracked: [] }>();

const { t } = useI18n();
const trackOpen = ref(false);
const note = ref<string | null>(null);
watch(
  () => props.keyword,
  () => {
    note.value = null;
  },
);

const items = () => ({
  items: [
    {
      keyword: props.keyword,
      locationCode: props.locationCode,
      languageCode: props.languageCode,
    },
  ],
});

function saved() {
  note.value = t("research.keywords.save.done", { count: 1 }, 1);
  emit("saved");
}
function tracked() {
  note.value = t("research.keywords.track.done", { count: 1 }, 1);
  emit("tracked");
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <AppCapabilityGate
      capability="project.spend"
      :label="$t('research.keywords.track.button')"
      :project-id="projectId"
      ><RhButton data-track @click="trackOpen = true">
        {{ $t("research.keywords.track.button") }}
      </RhButton></AppCapabilityGate
    >
    <AppCapabilityGate
      capability="project.write"
      :label="$t('research.keywords.save.button')"
      :project-id="projectId"
      ><AppSaveKeywordsPopover
        :project-id="projectId"
        :count="1"
        :source="items"
        @saved="saved"
    /></AppCapabilityGate>
    <AppRouteExportMenu
      :project-id="projectId"
      path="exports/serp-preview"
      :body="() => ({ previewCuid })"
      :disabled="previewCuid === null"
    />
    <p v-if="note" class="text-[13px] text-fg-2" role="status">{{ note }}</p>
    <AppResearchTrackDialog
      v-if="trackOpen"
      v-model:open="trackOpen"
      :project-id="projectId"
      :keywords="[keyword]"
      :location-code="locationCode"
      :language-code="languageCode"
      :subtitle="$t('research.serpPreview.trackSubtitle')"
      @tracked="tracked"
    />
  </div>
</template>
