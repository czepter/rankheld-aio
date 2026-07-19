<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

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
