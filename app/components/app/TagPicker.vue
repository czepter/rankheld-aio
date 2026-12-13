<script setup lang="ts">
/*
 * The project's tags as a checklist with "Neuer Tag" below. A new name is kept
 * by the caller until it is sent; the server creates the tag.
 */
import { ref } from "vue";

import type { KeywordTagUsageDto } from "~~/shared/types/saved-keywords";

const props = defineProps<{
  title: string;
  tags: readonly Pick<KeywordTagUsageDto, "id" | "name" | "color">[];
  checked: readonly number[];
  /** Carried by some of the rows only. */
  partial?: readonly number[];
  /** New names picked so far. */
  added?: readonly string[];
  disabled?: boolean;
}>();
const emit = defineEmits<{
  toggle: [id: number, checked: boolean];
  create: [name: string];
  remove: [name: string];
}>();

const name = ref("");
function create() {
  const value = name.value.trim();
  if (!value) return;
  const existing = props.tags.find(
    (tag) => tag.name.toLocaleLowerCase() === value.toLocaleLowerCase(),
  );
  if (existing) emit("toggle", existing.id, true);
  else emit("create", value);
  name.value = "";
}
</script>

<template>
  <fieldset class="flex min-w-0 flex-col gap-1.5" :disabled="disabled">
    <legend class="mb-2 text-[12.5px] text-fg-3">{{ title }}</legend>
    <div class="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
      <label
        v-for="tag in tags"
        :key="tag.id"
        class="flex cursor-pointer items-center gap-2.5 py-0.5"
      >
        <input
          type="checkbox"
          class="size-4 accent-fg"
          :checked="checked.includes(tag.id)"
          :indeterminate="partial?.includes(tag.id) ?? false"
          @change="
            emit('toggle', tag.id, ($event.target as HTMLInputElement).checked)
          "
        />
        <AppTagChip :name="tag.name" :color="tag.color" />
      </label>
      <label
        v-for="entry in added ?? []"
        :key="entry"
        class="flex cursor-pointer items-center gap-2.5 py-0.5"
      >
        <input
          type="checkbox"
          class="size-4 accent-fg"
          checked
          @change="emit('remove', entry)"
        />
        <span class="text-[13px] text-fg">{{ entry }}</span>
      </label>
    </div>
    <input
      v-model="name"
      type="text"
      maxlength="64"
      :placeholder="$t('research.keywords.tags.new')"
      :aria-label="$t('research.keywords.tags.new')"
      class="mt-1 h-[34px] w-full rounded-md border border-line bg-field px-3 text-sm text-fg placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring/50"
      @keydown.enter.prevent="create"
    />
  </fieldset>
</template>
