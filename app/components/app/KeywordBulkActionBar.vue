<script setup lang="ts">
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";

defineProps<{
  count: number;
  groups: { id: string; name: string }[];
  pages: { id: string; url: string }[];
}>();

const emit = defineEmits<{
  "assign-group": [groupId: string | null];
  "assign-target-page": [targetPageId: string | null];
  "set-frequency": [frequency: SerpFetchFrequency];
  "set-active": [active: boolean];
  clear: [];
}>();

// Each select is a fire-and-reset command, not bound state: the bar acts on a
// selection, so there is no single "current value" to display afterwards.
function onGroup(event: Event) {
  const target = event.target as HTMLSelectElement;
  if (target.value === "") return;
  emit("assign-group", target.value === "__none__" ? null : target.value);
  target.value = "";
}

function onTargetPage(event: Event) {
  const target = event.target as HTMLSelectElement;
  if (target.value === "") return;
  emit("assign-target-page", target.value === "__none__" ? null : target.value);
  target.value = "";
}

function onFrequency(event: Event) {
  const target = event.target as HTMLSelectElement;
  if (target.value === "") return;
  emit("set-frequency", target.value as SerpFetchFrequency);
  target.value = "";
}
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2"
    role="region"
    :aria-label="$t('serp.keywordsPage.bulkBar.selectedCount', { count })"
  >
    <span class="text-sm font-medium">
      {{ $t("serp.keywordsPage.bulkBar.selectedCount", { count }) }}
    </span>

    <select
      class="h-8 rounded-sm border border-border bg-secondary px-2 text-xs"
      :aria-label="$t('serp.keywordsPage.bulkBar.assignGroup')"
      @change="onGroup"
    >
      <option value="">
        {{ $t("serp.keywordsPage.bulkBar.assignGroup") }}
      </option>
      <option value="__none__">
        {{ $t("serp.keywordsPage.bulkBar.removeGroup") }}
      </option>
      <option v-for="g in groups" :key="g.id" :value="g.id">
        {{ g.name }}
      </option>
    </select>

    <select
      class="h-8 max-w-64 rounded-sm border border-border bg-secondary px-2 text-xs"
      :aria-label="$t('serp.keywordsPage.bulkBar.assignTargetPage')"
      @change="onTargetPage"
    >
      <option value="">
        {{ $t("serp.keywordsPage.bulkBar.assignTargetPage") }}
      </option>
      <option value="__none__">
        {{ $t("serp.keywordsPage.bulkBar.removeTargetPage") }}
      </option>
      <option v-for="p in pages" :key="p.id" :value="p.id">{{ p.url }}</option>
    </select>

    <select
      class="h-8 rounded-sm border border-border bg-secondary px-2 text-xs"
      :aria-label="$t('serp.keywordsPage.bulkBar.setFrequency')"
      @change="onFrequency"
    >
      <option value="">
        {{ $t("serp.keywordsPage.bulkBar.setFrequency") }}
      </option>
      <option v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
        {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
      </option>
    </select>

    <Button variant="outline" size="sm" @click="emit('set-active', false)">
      {{ $t("serp.keywordsPage.bulkBar.pause") }}
    </Button>
    <Button variant="outline" size="sm" @click="emit('set-active', true)">
      {{ $t("serp.keywordsPage.bulkBar.reactivate") }}
    </Button>

    <Button variant="ghost" size="sm" class="ml-auto" @click="emit('clear')">
      {{ $t("serp.keywordsPage.bulkBar.clear") }}
    </Button>
  </div>
</template>
