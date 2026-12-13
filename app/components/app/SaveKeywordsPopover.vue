<script setup lang="ts">
/* "Speichern" with the tags the keywords get. */
import { ref, watch } from "vue";

import type {
  KeywordTagUsageDto,
  SaveKeywordsResult,
  TagInput,
} from "~~/shared/types/saved-keywords";

const props = defineProps<{
  projectId: string;
  /** How many keywords are saved. */
  count: number;
  /** The body without tags: `{ from, keywords }` or `{ items }`. */
  source: () => Record<string, unknown>;
  label?: string;
}>();
const emit = defineEmits<{ saved: [result: SaveKeywordsResult] }>();

const { t } = useI18n();
const base = `/api/projects/${encodeURIComponent(props.projectId)}`;

const open = ref(false);
const tags = ref<KeywordTagUsageDto[]>([]);
const checked = ref<number[]>([]);
const added = ref<string[]>([]);
const saving = ref(false);
const error = ref<string | null>(null);

watch(open, async (isOpen) => {
  if (!isOpen) return;
  error.value = null;
  try {
    tags.value = await $fetch<KeywordTagUsageDto[]>(`${base}/keyword-tags`);
  } catch {
    tags.value = [];
  }
});

const toggle = (id: number, on: boolean) => {
  checked.value = on
    ? [...new Set([...checked.value, id])]
    : checked.value.filter((entry) => entry !== id);
};

async function save() {
  saving.value = true;
  error.value = null;
  const picked: TagInput[] = [...checked.value, ...added.value];
  try {
    const result = await $fetch<SaveKeywordsResult>(`${base}/saved-keywords`, {
      method: "POST",
      body: {
        ...props.source(),
        ...(picked.length ? { tags: picked } : {}),
      },
    });
    open.value = false;
    checked.value = [];
    added.value = [];
    emit("saved", result);
  } catch (failure) {
    const code = (failure as { data?: { data?: { code?: string } } }).data?.data
      ?.code;
    error.value = t(
      code === "over_limit"
        ? "research.keywords.save.overLimit"
        : "research.keywords.save.failed",
    );
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <RhButton variant="secondary">
        {{ label ?? $t("research.keywords.save.button") }}
      </RhButton>
    </PopoverTrigger>
    <PopoverContent align="start" class="w-72">
      <AppTagPicker
        :title="t('research.keywords.save.title', { count }, count)"
        :tags="tags"
        :checked="checked"
        :added="added"
        :disabled="saving"
        @toggle="toggle"
        @create="(name: string) => (added = [...new Set([...added, name])])"
        @remove="
          (name: string) => (added = added.filter((entry) => entry !== name))
        "
      />
      <p v-if="error" role="alert" class="mt-2 text-[13px] text-red">
        {{ error }}
      </p>
      <div class="mt-3 flex gap-2 border-t border-line pt-3">
        <RhButton :disabled="saving" data-save @click="save">
          {{ $t("research.keywords.save.button") }}
        </RhButton>
        <RhButton variant="secondary" @click="open = false">
          {{ $t("cost.confirm.cancel") }}
        </RhButton>
      </div>
    </PopoverContent>
  </Popover>
</template>
