<script setup lang="ts">
import { DETAIL_TABLE_SCROLL_CLASS } from "~/utils/detail-format";

/* The scroll box of a wide table. Only while columns are out of sight does it
   say so, take the focus and name itself, so the keyboard can scroll it. */
defineProps<{
  /** Names the scroll area, usually with the table's heading. */
  label: string;
}>();

const box = ref<HTMLElement | null>(null);
const overflowing = ref(false);

const measure = () => {
  const element = box.value;
  overflowing.value = Boolean(
    element && element.scrollWidth > element.clientWidth,
  );
};

let observer: ResizeObserver | undefined;

onMounted(() => {
  observer = new ResizeObserver(measure);
  /* The box follows the window, its table the rows and the view. */
  for (const element of [box.value, box.value?.firstElementChild]) {
    if (element) observer.observe(element);
  }
  measure();
});
onUpdated(measure);
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div class="min-w-0">
    <p v-if="overflowing" class="mb-1.5 text-[12.5px] text-fg-3">
      {{ $t("detail.table.scrollHint") }}
    </p>
    <div
      ref="box"
      :class="[
        DETAIL_TABLE_SCROLL_CLASS,
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
      ]"
      :tabindex="overflowing ? 0 : undefined"
      :role="overflowing ? 'region' : undefined"
      :aria-label="overflowing ? label : undefined"
    >
      <slot />
    </div>
  </div>
</template>
