<script setup lang="ts">
/* The label of a KPI tile that opens its details below the strip. The button
   covers the whole tile through its pseudo-element, so it sits inside the `dt`
   (a button cannot wrap the term and its numbers in a `dl`). */
defineProps<{
  label: string;
  pressed: boolean;
  /** Accessible name, e.g. "Impressionen im Diagramm zeigen". */
  name: string;
}>();

defineEmits<{ select: [] }>();
</script>

<template>
  <button
    type="button"
    class="flex min-w-0 cursor-pointer items-center gap-1.5 text-left after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
    :class="pressed ? 'text-fg' : 'group-hover:text-fg'"
    :aria-expanded="pressed"
    :aria-label="name"
    @click="$emit('select')"
  >
    <span
      class="min-w-0"
      :class="
        pressed
          ? 'underline decoration-blue decoration-2 underline-offset-[5px]'
          : ''
      "
    >
      {{ label }}
    </span>
    <span
      class="-my-0.5 grid size-[22px] shrink-0 place-items-center rounded-md group-hover:bg-raised"
      :class="pressed ? 'bg-raised' : ''"
    >
      <Icon
        name="lucide:chevron-down"
        class="size-3.5"
        :class="pressed ? 'rotate-180' : ''"
        aria-hidden="true"
      />
    </span>
  </button>
</template>
