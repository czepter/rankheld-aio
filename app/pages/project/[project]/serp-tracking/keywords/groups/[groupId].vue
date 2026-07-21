<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { SERP_FETCH_FREQUENCIES, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Gruppe" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;

const { data, refresh } = await useAsyncData(
  `tracked-keyword-group:${projectId}:${groupId}`,
  () =>
    $fetch<{ id: string; name: string; keywords: TrackedKeywordDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups/${encodeURIComponent(groupId)}`,
    ),
);

const bulkFrequency = ref<SerpFetchFrequency>("medium");
const applyingBulkFrequency = ref(false);

async function applyBulkFrequency() {
  const ids = (data.value?.keywords ?? []).map((k) => k.id);
  if (ids.length === 0) return;
  applyingBulkFrequency.value = true;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/bulk-frequency`,
      { method: "POST", body: { ids, fetchFrequency: bulkFrequency.value } },
    );
    await refresh();
  } finally {
    applyingBulkFrequency.value = false;
  }
}

async function removeFromGroup(keyword: TrackedKeywordDto) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keyword.id)}`,
    { method: "PATCH", body: { groupId: null } },
  );
  await refresh();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keyword-Gruppen", to: localePath(`/project/${projectId}/serp-tracking/keywords/groups`) },
  { label: data.value?.name ?? "" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="data?.name ?? ''" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card flex items-center gap-3 p-4">
        <select
          v-model="bulkFrequency"
          class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm"
        >
          <option v-for="tier in SERP_FETCH_FREQUENCIES" :key="tier" :value="tier">
            {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </option>
        </select>
        <Button :disabled="applyingBulkFrequency" @click="applyBulkFrequency">
          {{ $t("serp.groupDetail.setFrequencyLabel") }}
        </Button>
      </div>
      <div class="prototype-card overflow-hidden">
        <ul class="divide-y divide-border">
          <li
            v-for="k in data?.keywords ?? []"
            :key="k.id"
            class="flex items-center justify-between px-4 py-2.5 text-sm"
          >
            <span class="font-medium">{{ k.keyword }}</span>
            <span class="flex items-center gap-3 text-xs text-muted-foreground">
              <AppRankDeltaCell :change="k.change" />
              <Button
                v-if="k.groupIsManual"
                variant="outline"
                size="sm"
                @click="removeFromGroup(k)"
              >
                Aus Gruppe entfernen
              </Button>
              <span v-else class="italic">Regelbasiert</span>
            </span>
          </li>
        </ul>
        <p v-if="(data?.keywords.length ?? 0) === 0" class="px-4 py-6 text-sm text-muted-foreground">
          Keine Keywords in dieser Gruppe.
        </p>
      </div>
    </section>
  </div>
</template>
