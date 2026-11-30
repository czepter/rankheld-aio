<script setup lang="ts">
export type RhFact = {
  key: string;
  label: string;
  value: string;
  /** Links the value. */
  to?: string;
  /** Links the label. */
  labelTo?: string;
  /** Hover text, for a shortened value or an addition. */
  title?: string;
  muted?: boolean;
};

/* Label on the left, value on the right, one hairline per row. */
defineProps<{ items: RhFact[] }>();
</script>

<template>
  <dl class="mt-1 divide-y divide-line-soft">
    <div
      v-for="item in items"
      :key="item.key"
      class="flex items-baseline justify-between gap-4 py-2.5 text-sm"
    >
      <dt class="max-w-[60%] shrink-0 break-words text-fg-2">
        <NuxtLink
          v-if="item.labelTo"
          :to="item.labelTo"
          class="text-blue-ink hover:underline"
        >
          {{ item.label }}
        </NuxtLink>
        <template v-else>{{ item.label }}</template>
      </dt>
      <dd
        class="min-w-0 text-right [overflow-wrap:anywhere]"
        :class="item.muted ? 'text-fg-3' : 'text-fg'"
        :title="item.title"
      >
        <NuxtLink
          v-if="item.to"
          :to="item.to"
          class="text-blue-ink hover:underline"
        >
          {{ item.value }}
        </NuxtLink>
        <template v-else>{{ item.value }}</template>
      </dd>
    </div>
  </dl>
</template>
