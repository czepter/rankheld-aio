<script setup lang="ts">
import { formatIsoDay } from "~~/shared/utils/detail-format";

export type AnnotationDetail = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  summary?: {
    averagePosition: number | null;
    isPartial: boolean;
    positionDelta: number | null;
    status: string;
  };
};

const props = withDefaults(
  defineProps<{
    annotations: AnnotationDetail[];
    errorText?: string;
    open: boolean;
    pending?: boolean;
    selectedAnnotationId?: string | null;
  }>(),
  {
    errorText: "",
    pending: false,
    selectedAnnotationId: null,
  },
);

const emit = defineEmits<{
  "update:open": [value: boolean];
  "update:selectedAnnotationId": [value: string | null];
  save: [
    payload: {
      date: string;
      id: string;
      keywords: string[];
      note: string;
      pages: string[];
    },
  ];
}>();

const { locale } = useI18n();
const isEditing = ref(false);
const draftDate = ref("");
const draftNote = ref("");
const draftKeywords = ref<string[]>([]);
const draftPages = ref<string[]>([]);

const selectedAnnotationId = computed({
  get: () => props.selectedAnnotationId ?? props.annotations[0]?.id ?? null,
  set: (value) => emit("update:selectedAnnotationId", value),
});

const selectedAnnotation = computed(
  () =>
    props.annotations.find(
      (annotation) => annotation.id === selectedAnnotationId.value,
    ) ?? props.annotations[0],
);

const linkedKeywords = computed(() => selectedAnnotation.value?.keywords ?? []);
const linkedPages = computed(() => selectedAnnotation.value?.pages ?? []);

function resetDraft() {
  const annotation = selectedAnnotation.value;
  draftDate.value = annotation?.date ?? "";
  draftNote.value = annotation?.note ?? "";
  draftKeywords.value = [...(annotation?.keywords ?? [])];
  draftPages.value = [...(annotation?.pages ?? [])];
}

watch(
  () => [selectedAnnotation.value?.id, props.open],
  () => {
    isEditing.value = false;
    resetDraft();
  },
  { immediate: true },
);

function closeModal() {
  emit("update:open", false);
}

function startEditing() {
  resetDraft();
  isEditing.value = true;
}

function cancelEditing() {
  isEditing.value = false;
  resetDraft();
}

function saveDraft() {
  const annotation = selectedAnnotation.value;
  if (!annotation) return;

  emit("save", {
    id: annotation.id,
    date: draftDate.value,
    note: draftNote.value.trim(),
    keywords: draftKeywords.value,
    pages: draftPages.value,
  });
}
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 px-4"
  >
    <form
      class="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-md border border-border bg-card p-5 shadow-xl"
      @submit.prevent="saveDraft"
    >
      <div class="mb-4 flex items-start justify-between gap-4">
        <div>
          <h3 class="text-sm font-semibold">
            {{ $t("detail.noteModal.title") }}
          </h3>
          <p class="mt-1 text-xs text-muted-foreground">
            {{
              selectedAnnotation
                ? formatIsoDay(selectedAnnotation.date, locale)
                : ""
            }}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="size-8"
          :aria-label="$t('detail.noteModal.close')"
          @click="closeModal"
        >
          <Icon name="lucide:x" class="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div v-if="annotations.length > 1" class="mb-4 grid gap-2">
        <span class="text-xs font-medium text-muted-foreground">
          {{ $t("detail.noteModal.sameDay") }}
        </span>
        <div class="grid gap-2 sm:grid-cols-2">
          <button
            v-for="annotation in annotations"
            :key="annotation.id"
            type="button"
            :class="[
              'rounded-md border px-3 py-2 text-left text-sm transition-colors',
              annotation.id === selectedAnnotationId
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border hover:bg-secondary',
            ]"
            @click="selectedAnnotationId = annotation.id"
          >
            <span class="block truncate font-medium">{{
              annotation.note
            }}</span>
            <span class="mt-1 block text-xs text-muted-foreground">
              {{
                $t(
                  "detail.noteModal.keywordCount",
                  { count: annotation.keywords.length },
                  annotation.keywords.length,
                )
              }}
              ·
              {{
                $t(
                  "detail.noteModal.pageCount",
                  { count: annotation.pages.length },
                  annotation.pages.length,
                )
              }}
            </span>
          </button>
        </div>
      </div>

      <div v-if="selectedAnnotation" class="grid gap-4">
        <div
          v-if="selectedAnnotation.summary"
          class="grid gap-2 sm:grid-cols-3"
        >
          <div class="rounded-md border border-border p-3">
            <p class="text-[11px] text-muted-foreground">
              {{ $t("detail.noteModal.status") }}
            </p>
            <p class="mt-1 text-sm font-semibold">
              {{ selectedAnnotation.summary.status }}
            </p>
          </div>
          <div class="rounded-md border border-border p-3">
            <p class="text-[11px] text-muted-foreground">
              {{ $t("detail.noteModal.avgPosition") }}
            </p>
            <p class="mt-1 text-sm font-semibold">
              {{ selectedAnnotation.summary.averagePosition ?? "—" }}
            </p>
          </div>
          <div class="rounded-md border border-border p-3">
            <p class="text-[11px] text-muted-foreground">
              {{ $t("detail.noteModal.effect") }}
            </p>
            <p class="mt-1 text-sm font-semibold">
              <AppRankDeltaCell
                :change="selectedAnnotation.summary.positionDelta"
                suffix="Pos."
              />
            </p>
          </div>
        </div>

        <template v-if="isEditing">
          <label class="block">
            <span
              class="mb-1.5 block text-xs font-medium text-muted-foreground"
            >
              {{ $t("detail.noteModal.date") }}
            </span>
            <Input v-model="draftDate" type="date" required />
          </label>

          <label class="block">
            <span
              class="mb-1.5 block text-xs font-medium text-muted-foreground"
            >
              {{ $t("detail.noteModal.note") }}
            </span>
            <textarea
              v-model="draftNote"
              class="min-h-24 w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              required
            />
          </label>

          <div class="grid gap-4 sm:grid-cols-2">
            <AppAnnotationLinkEditor
              v-model="draftKeywords"
              :label="$t('detail.noteModal.keywords')"
              :placeholder="$t('detail.noteModal.addKeyword')"
            />
            <AppAnnotationLinkEditor
              v-model="draftPages"
              :label="$t('detail.noteModal.pages')"
              :placeholder="$t('detail.noteModal.addPage')"
            />
          </div>
        </template>

        <template v-else>
          <div>
            <p class="text-xs font-medium text-muted-foreground">
              {{ $t("detail.noteModal.note") }}
            </p>
            <p class="mt-1 text-sm font-semibold">
              {{ selectedAnnotation.note }}
            </p>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <p class="mb-2 text-xs font-medium text-muted-foreground">
                {{ $t("detail.noteModal.keywords") }}
              </p>
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="keyword in linkedKeywords"
                  :key="keyword"
                  class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs"
                >
                  {{ keyword }}
                </span>
                <span
                  v-if="linkedKeywords.length === 0"
                  class="text-xs text-muted-foreground"
                >
                  {{ $t("detail.noteModal.noKeywords") }}
                </span>
              </div>
            </div>
            <div>
              <p class="mb-2 text-xs font-medium text-muted-foreground">
                {{ $t("detail.noteModal.pages") }}
              </p>
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="page in linkedPages"
                  :key="page"
                  class="rounded-sm border border-border bg-secondary px-2 py-1 text-xs"
                >
                  {{ page }}
                </span>
                <span
                  v-if="linkedPages.length === 0"
                  class="text-xs text-muted-foreground"
                >
                  {{ $t("detail.noteModal.noPages") }}
                </span>
              </div>
            </div>
          </div>
        </template>
      </div>

      <!-- Mounted as long as the modal is, so an error put into it is
           announced. It empties while a save runs, so the same failure is
           announced again. -->
      <div aria-live="assertive">
        <p v-if="errorText && !pending" class="mt-4 text-sm text-destructive">
          {{ errorText }}
        </p>
      </div>

      <div class="mt-5 flex justify-end gap-2">
        <Button
          v-if="isEditing"
          type="button"
          variant="outline"
          @click="cancelEditing"
        >
          {{ $t("detail.common.cancel") }}
        </Button>
        <Button v-else type="button" variant="outline" @click="closeModal">
          {{ $t("detail.noteModal.close") }}
        </Button>
        <AppCapabilityGate v-if="!isEditing" capability="project.write">
          <Button type="button" @click="startEditing">
            {{ $t("detail.noteModal.edit") }}
          </Button>
        </AppCapabilityGate>
        <Button v-else type="submit" :disabled="pending">
          {{ $t("detail.noteModal.save") }}
        </Button>
      </div>
    </form>
  </div>
</template>
