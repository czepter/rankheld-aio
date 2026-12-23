<script setup lang="ts">
/* A team's initial; without a name, the sign for all properties. */
const props = defineProps<{ name?: string; small?: boolean }>();

const initial = computed(() =>
  ([...(props.name?.trim() ?? "")][0] ?? "").toUpperCase(),
);
</script>

<template>
  <span
    class="grid shrink-0 place-items-center rounded-md border border-line bg-icon-bg font-medium text-fg-2"
    :class="small ? 'size-6 text-[12px]' : 'size-[34px] text-[15px]'"
    aria-hidden="true"
  >
    <template v-if="initial">{{ initial }}</template>
    <Icon v-else name="lucide:layers" :class="small ? 'size-3.5' : 'size-4'" />
  </span>
</template>
