<script setup lang="ts">
import type {
  CreateTrackedKeywordsResponse,
} from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ tracked: [] }>();

const { t } = useI18n();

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
    errorMessage.value = t("serp.trackDialog.errorEmpty");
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
    errorMessage.value = t("serp.trackDialog.errorSubmit");
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child>
      <Button>{{ $t("serp.rankings.addKeyword") }}</Button>
    </DialogTrigger>
    <DialogContent class="max-w-sm">
      <DialogHeader>
        <DialogTitle>{{ $t("serp.trackDialog.title") }}</DialogTitle>
      </DialogHeader>
      <textarea
        v-model="keywordsInput"
        rows="5"
        :placeholder="$t('serp.trackDialog.keywordPlaceholder')"
        class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
      />
      <select
        v-model="device"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
      >
        <option value="desktop">{{ $t("serp.device.desktop") }}</option>
        <option value="mobile">{{ $t("serp.device.mobile") }}</option>
      </select>
      <p v-if="errorMessage" class="text-xs text-destructive">{{ errorMessage }}</p>
      <DialogFooter>
        <Button variant="outline" @click="open = false">{{ $t("serp.trackDialog.cancel") }}</Button>
        <Button :disabled="submitting" @click="submit">
          {{ submitting ? $t("serp.trackDialog.submitting") : $t("serp.trackDialog.submit") }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
