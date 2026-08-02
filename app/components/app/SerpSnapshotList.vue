<script setup lang="ts">
import { displayUrl } from "~/utils/prototype-format";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";

defineProps<{ snapshot: SerpSnapshot }>();
</script>

<template>
  <ul class="divide-y divide-border">
    <li
      v-for="item in snapshot.items"
      :key="`${item.rank}-${item.url}`"
      class="flex items-center gap-3 px-3 py-2 text-sm"
      :class="
        item.domain === snapshot.ownDomain ? 'bg-primary/5' : ''
      "
    >
      <span class="w-8 shrink-0 font-mono tabular-nums text-xs text-muted-foreground">{{
        item.rank
      }}</span>
      <span class="flex-1 truncate">{{ displayUrl(item.url) }}</span>
      <span
        v-if="item.domain === snapshot.ownDomain"
        class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
      >{{ $t("serp.detail.ownDomainTag") }}</span>
    </li>
  </ul>
</template>
