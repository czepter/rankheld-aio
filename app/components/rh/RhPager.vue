<script setup lang="ts">
const props = defineProps<{
  /** Range and total of the filtered rows. */
  rangeText: string;
  sumText?: string | null;
  page: number;
  pages: number;
  label: string;
  previousLabel: string;
  nextLabel: string;
}>();

const emit = defineEmits<{ "update:page": [value: number] }>();

const atStart = computed(() => props.page <= 1);
const atEnd = computed(() => props.page >= props.pages);

const go = (page: number) => {
  if (page >= 1 && page <= props.pages) emit("update:page", page);
};

/* `aria-disabled` rather than `disabled`: a disabled button drops the focus,
   which throws a keyboard user to the top of the page on the last page. */
const buttonClass =
  "grid size-8 cursor-pointer place-items-center rounded-md bg-raised text-fg hover:bg-btn-hover focus-visible:outline-2 focus-visible:outline-ring aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-raised";
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2"
  >
    <p aria-live="polite">
      {{ rangeText }}<template v-if="sumText"> · {{ sumText }}</template>
    </p>
    <nav v-if="pages > 1" class="flex items-center gap-2" :aria-label="label">
      <button
        type="button"
        :class="buttonClass"
        :aria-label="previousLabel"
        :aria-disabled="atStart"
        @click="go(page - 1)"
      >
        <Icon name="lucide:chevron-left" class="size-4" aria-hidden="true" />
      </button>
      <span class="tabular-nums">{{ page }} / {{ pages }}</span>
      <button
        type="button"
        :class="buttonClass"
        :aria-label="nextLabel"
        :aria-disabled="atEnd"
        @click="go(page + 1)"
      >
        <Icon name="lucide:chevron-right" class="size-4" aria-hidden="true" />
      </button>
    </nav>
  </div>
</template>
