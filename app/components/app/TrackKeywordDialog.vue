<script setup lang="ts">
import type {
  CreateTrackedKeywordsResponse,
} from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ tracked: [] }>();

const open = ref(false);
const keywordsInput = ref("");
const device = ref<SerpKeywordDevice>("desktop");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

const parsedKeywords = computed(() =>
  keywordsInput.value
    .split(/[\n,]/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0),
);

async function submit() {
  if (parsedKeywords.value.length === 0) {
    errorMessage.value = "Bitte mindestens ein Keyword eingeben.";
    return;
  }
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch<CreateTrackedKeywordsResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/tracked-keywords`,
      { method: "POST", body: { keywords: parsedKeywords.value, device: device.value } },
    );
    keywordsInput.value = "";
    open.value = false;
    emit("tracked");
  } catch {
    errorMessage.value = "Speichern fehlgeschlagen. Bitte erneut versuchen.";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div>
    <Button @click="open = true">Keyword hinzufügen</Button>
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex justify-end bg-black/40"
      @click.self="open = false"
    >
      <div class="h-full w-full max-w-sm space-y-4 bg-background p-4 shadow-xl">
        <h2 class="text-sm font-semibold">Keyword verfolgen</h2>
        <textarea
          v-model="keywordsInput"
          rows="5"
          placeholder="Ein Keyword pro Zeile"
          class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
        />
        <select
          v-model="device"
          class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
        >
          <option value="desktop">Desktop</option>
          <option value="mobile">Mobil</option>
        </select>
        <p v-if="errorMessage" class="text-xs text-destructive">{{ errorMessage }}</p>
        <div class="flex justify-end gap-2">
          <Button variant="outline" @click="open = false">Abbrechen</Button>
          <Button :disabled="submitting" @click="submit">
            {{ submitting ? "Wird gespeichert…" : "Tracking starten" }}
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
