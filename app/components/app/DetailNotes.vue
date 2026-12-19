<script setup lang="ts">
import { FocusScope } from "reka-ui";
import { formatIsoDay } from "~~/shared/utils/detail-format";
import {
  noteTitle,
  type NoteMark,
  type OverviewNote,
} from "~/utils/overview-notes";

/* The rail section behind the chart marks: the marks themselves are passive,
   so a note is opened, read and edited from here. */
const props = defineProps<{
  projectId: string;
  notes: OverviewNote[];
  marks: NoteMark[];
  failed?: boolean;
}>();

const emit = defineEmits<{ changed: [] }>();

const { t, locale } = useI18n();

const rows = computed(() =>
  [...props.notes]
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
    .map((note) => ({
      ...note,
      title: `${formatIsoDay(note.date, locale.value)} · ${noteTitle(note.note)}`,
      mark: props.marks.find((mark) => mark.date === note.date)?.number,
    })),
);

const selectedId = ref<string | null>(null);
const saving = ref(false);
const saveError = ref("");

const selected = computed(
  () => props.notes.find((note) => note.id === selectedId.value) ?? null,
);
const sameDay = computed(() =>
  props.notes.filter((note) => note.date === selected.value?.date),
);

const open = (id: string) => {
  saveError.value = "";
  selectedId.value = id;
};

const close = () => {
  selectedId.value = null;
};

async function save(payload: {
  date: string;
  id: string;
  keywords: string[];
  note: string;
  pages: string[];
}) {
  saving.value = true;
  saveError.value = "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/annotations/${encodeURIComponent(payload.id)}`,
      {
        method: "PUT",
        body: {
          date: payload.date,
          note: payload.note,
          keywords: payload.keywords,
          pages: payload.pages,
        },
      },
    );
    close();
    emit("changed");
  } catch (error) {
    console.error("Failed to update note", error);
    saveError.value = t("detail.notes.saveError");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="failed || rows.length > 0" class="min-w-0">
    <RhRowList :title="$t('detail.notes.title')">
      <AppDetailState
        v-if="failed"
        kind="error"
        :message="$t('detail.notes.loadError')"
        compact
        @retry="emit('changed')"
      />
      <button
        v-for="row in rows"
        :key="row.id"
        type="button"
        class="group block w-full cursor-pointer py-3 text-left"
        @click="open(row.id)"
      >
        <span
          class="block truncate text-[15px] text-fg decoration-dash underline-offset-[3px] group-hover:underline"
        >
          {{ row.title }}
        </span>
        <span v-if="row.mark" class="mt-0.5 block text-[13.5px] text-fg-2">
          {{ $t("detail.notes.mark", { number: row.mark }) }}
        </span>
      </button>
    </RhRowList>

    <!-- Keeps the keyboard inside the open note and gives the focus back to
         its row on close. -->
    <FocusScope
      v-if="selected"
      trapped
      loop
      as="div"
      role="dialog"
      aria-modal="true"
      :aria-label="$t('detail.notes.dialogLabel')"
      @keydown.esc.stop="close"
    >
      <AppAnnotationDetailModal
        :open="true"
        :annotations="sameDay"
        :selected-annotation-id="selectedId"
        :pending="saving"
        :error-text="saveError"
        @update:open="close"
        @update:selected-annotation-id="selectedId = $event"
        @save="save"
      />
    </FocusScope>
  </div>
</template>
