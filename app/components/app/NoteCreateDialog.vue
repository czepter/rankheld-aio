<script setup lang="ts">
import { toIsoDay } from "~/utils/iso-day";

/**
 * A new note: a day and a text. Keywords and pages can be linked afterwards in
 * the note's detail dialog.
 */
const props = defineProps<{
  projectId: string;
  /** Linked to the new note, for a note made from a keyword or page. */
  defaultKeywords?: string[];
  defaultPages?: string[];
  /** Preselected day; today without it. */
  defaultDate?: string;
  /** What the text field starts with. */
  defaultNote?: string;
}>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ created: [] }>();

const { t } = useI18n();

/* Same limit as the POST endpoint. */
const NOTE_MAX_LENGTH = 1000;

const date = ref("");
const note = ref("");
const pending = ref(false);
const error = ref("");

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    date.value = props.defaultDate ?? toIsoDay(new Date());
    note.value = (props.defaultNote ?? "").slice(0, NOTE_MAX_LENGTH);
    error.value = "";
  },
  { immediate: true },
);

const canSave = computed(
  () => Boolean(date.value && note.value.trim()) && !pending.value,
);

async function save() {
  if (!canSave.value) return;
  pending.value = true;
  error.value = "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/annotations`,
      {
        method: "POST",
        body: {
          date: date.value,
          note: note.value.trim(),
          keywords: props.defaultKeywords ?? [],
          pages: props.defaultPages ?? [],
        },
      },
    );
    open.value = false;
    emit("created");
  } catch (saveError) {
    console.error("Failed to create note", saveError);
    error.value = t("detail.notes.saveError");
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <AppCapabilityGate capability="project.write">
    <Dialog v-model:open="open">
      <DialogContent class="max-w-md" :aria-describedby="undefined">
        <DialogHeader>
          <DialogTitle>{{ $t("detail.noteDialog.title") }}</DialogTitle>
        </DialogHeader>

        <form class="grid gap-4" @submit.prevent="save">
          <label class="grid gap-1.5 text-sm">
            <span class="text-muted-foreground">
              {{ $t("detail.noteDialog.date") }}
            </span>
            <Input v-model="date" type="date" required />
          </label>
          <label class="grid gap-1.5 text-sm">
            <span class="text-muted-foreground">
              {{ $t("detail.noteDialog.note") }}
            </span>
            <textarea
              v-model="note"
              :maxlength="NOTE_MAX_LENGTH"
              rows="4"
              required
              class="min-h-24 w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              :placeholder="$t('detail.noteDialog.placeholder')"
            />
          </label>
          <p v-if="error" class="text-sm text-destructive" role="alert">
            {{ error }}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" @click="open = false">
              {{ $t("detail.common.cancel") }}
            </Button>
            <Button type="submit" :disabled="!canSave">
              {{ $t("detail.noteDialog.save") }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </AppCapabilityGate>
</template>
