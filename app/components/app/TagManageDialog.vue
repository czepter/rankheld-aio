<script setup lang="ts">
/* "Tags verwalten": rename, recolour and delete the project's tags. */
import { ref, watch } from "vue";

import { tagDotClass } from "~/utils/tag-colors";
import type { KeywordTagUsageDto } from "~~/shared/types/saved-keywords";
import { TAG_COLOR_COUNT } from "~~/shared/utils/saved-keywords";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ projectId: string; tags: KeywordTagUsageDto[] }>();
const emit = defineEmits<{ changed: [] }>();

const { t } = useI18n();
const base = `/api/projects/${encodeURIComponent(props.projectId)}/keyword-tags`;

/** A tag in use asks once more before it goes. */
const confirming = ref<number | null>(null);
const error = ref<string | null>(null);
watch(open, () => {
  confirming.value = null;
  error.value = null;
});

const colors = Array.from({ length: TAG_COLOR_COUNT }, (_, i) => i + 1);

async function patch(id: number, body: { name?: string; color?: number }) {
  error.value = null;
  try {
    await $fetch(`${base}/${id}`, { method: "PATCH", body });
    emit("changed");
  } catch (failure) {
    error.value = t(
      (failure as { statusCode?: number }).statusCode === 409
        ? "research.saved.tags.duplicate"
        : "research.saved.tags.failed",
    );
  }
}

function rename(tag: KeywordTagUsageDto, value: string) {
  const name = value.trim();
  if (name && name !== tag.name) void patch(tag.id, { name });
}

async function remove(tag: KeywordTagUsageDto) {
  error.value = null;
  const used = tag.savedCount + tag.trackedCount > 0;
  if (used && confirming.value !== tag.id) {
    confirming.value = tag.id;
    return;
  }
  try {
    await $fetch(`${base}/${tag.id}${used ? "?force=1" : ""}`, {
      method: "DELETE",
    });
    confirming.value = null;
    emit("changed");
  } catch (failure) {
    /* The tag got keywords since the list was read: ask now. */
    if ((failure as { statusCode?: number }).statusCode === 409) {
      confirming.value = tag.id;
      emit("changed");
      return;
    }
    error.value = t("research.saved.tags.failed");
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[90vh] max-w-md overflow-y-auto">
      <DialogHeader>
        <DialogTitle class="font-serif text-[21px] font-normal">{{
          $t("research.saved.tags.manage")
        }}</DialogTitle>
        <DialogDescription class="sr-only">{{
          $t("research.saved.tags.manage")
        }}</DialogDescription>
      </DialogHeader>
      <p v-if="!tags.length" class="text-[13.5px] text-fg-2">
        {{ $t("research.saved.tags.none") }}
      </p>
      <ul class="flex flex-col">
        <li
          v-for="tag in tags"
          :key="tag.id"
          class="flex flex-col gap-2 border-b border-line-soft py-3 last:border-b-0"
        >
          <div class="flex items-center gap-2">
            <input
              type="text"
              maxlength="64"
              :value="tag.name"
              :aria-label="$t('research.saved.tags.name', { tag: tag.name })"
              class="h-[34px] min-w-0 flex-1 rounded-md border border-line bg-field px-3 text-sm text-fg"
              @change="rename(tag, ($event.target as HTMLInputElement).value)"
            />
            <RhButton variant="secondary" @click="remove(tag)">
              {{ $t("research.saved.delete.confirm") }}
            </RhButton>
          </div>
          <div
            class="flex flex-wrap gap-1"
            role="group"
            :aria-label="$t('research.saved.tags.color', { tag: tag.name })"
          >
            <button
              v-for="color in colors"
              :key="color"
              type="button"
              class="grid size-6 cursor-pointer place-items-center rounded-md"
              :class="tag.color === color ? 'ring-2 ring-fg-2' : ''"
              :aria-label="$t('research.saved.tags.colorNumber', { color })"
              :aria-pressed="tag.color === color"
              @click="patch(tag.id, { color })"
            >
              <span
                class="size-3.5 rounded-[3px]"
                :class="tagDotClass(color)"
              />
            </button>
          </div>
          <p
            v-if="confirming === tag.id"
            role="alert"
            class="text-[13px] text-red"
          >
            {{
              $t("research.saved.tags.confirm", {
                tag: tag.name,
                tracked: tag.trackedCount,
                saved: tag.savedCount,
              })
            }}
          </p>
        </li>
      </ul>
      <p v-if="error" role="alert" class="text-[13px] text-red">{{ error }}</p>
    </DialogContent>
  </Dialog>
</template>
