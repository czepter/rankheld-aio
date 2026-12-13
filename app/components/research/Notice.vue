<script setup lang="ts">
/* A banner above a result: one sentence, at most one action on the right. */
withDefaults(
  defineProps<{
    tone?: "info" | "warn" | "bad";
    /** The bold first sentence. */
    title?: string;
    text?: string;
  }>(),
  { tone: "info", title: undefined, text: undefined },
);

const TONE = { info: "bg-raised", warn: "bg-amber-bg", bad: "bg-red-bg" };
const ICON = { info: "text-fg-3", warn: "text-amber", bad: "text-red" };
</script>

<template>
  <div
    :role="tone === 'info' ? 'status' : 'alert'"
    :data-notice="tone"
    class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-4 py-3 text-[13.5px] text-fg-2"
    :class="TONE[tone]"
  >
    <Icon
      :name="tone === 'info' ? 'lucide:info' : 'lucide:triangle-alert'"
      class="size-4 shrink-0"
      :class="ICON[tone]"
      aria-hidden="true"
    />
    <p class="min-w-0 flex-1 basis-56">
      <b v-if="title" class="font-medium text-fg">{{ `${title} ` }}</b
      >{{ text }}
    </p>
    <div v-if="$slots.default" class="flex flex-wrap items-center gap-2">
      <slot />
    </div>
  </div>
</template>
