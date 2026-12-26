<script setup lang="ts">
import type { RhFact } from "~/utils/rh-types";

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
      <dt class="max-w-[60%] shrink-0 text-fg-2 [overflow-wrap:anywhere]">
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
        :class="item.muted ? 'text-fg-2' : 'text-fg'"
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
        <span v-if="item.note" class="block text-[12.5px] text-fg-2">{{
          item.note
        }}</span>
      </dd>
    </div>
  </dl>
</template>
