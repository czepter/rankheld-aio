<script setup lang="ts">
/* The round tick of a measure, drawn like the steps on the recommendations. It
   is its own button, so ticking never selects the row it sits in. The label
   names the action, e.g. "Titel erledigt". While it is disabled it stays
   focusable (`aria-disabled`), so a keyboard user keeps their place. */
const props = defineProps<{
  done: boolean;
  label: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ toggle: [] }>();

function toggle() {
  if (!props.disabled) emit("toggle");
}
</script>

<template>
  <button
    type="button"
    role="checkbox"
    class="group grid size-6 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    :aria-checked="done"
    :aria-label="label"
    :aria-disabled="disabled ? true : undefined"
    @click.stop="toggle"
  >
    <span
      class="grid size-5 place-items-center rounded-full border-[1.5px] transition-colors"
      :class="
        done
          ? 'border-green bg-green-bg text-green'
          : 'border-dash group-hover:border-fg-3'
      "
    >
      <Icon v-if="done" name="lucide:check" class="size-3" aria-hidden="true" />
    </span>
  </button>
</template>
