<script setup lang="ts">
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Gruppen" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
};

const { data, refresh } = await useAsyncData(
  `tracked-keyword-groups:${projectId}`,
  () =>
    $fetch<{ groups: TrackedKeywordGroupDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
    ),
  { default: () => ({ groups: [] }) },
);

const showForm = ref(false);
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

async function onSubmit(payload: { name: string; rules: KeywordGroupRuleInput[] }) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`, {
      method: "POST",
      body: payload,
    });
    showForm.value = false;
    await refresh();
  } catch (error) {
    errorMessage.value = "Erstellen fehlgeschlagen.";
  } finally {
    submitting.value = false;
  }
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keyword-Gruppen" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Keyword-Gruppen" :crumbs="crumbs">
      <template #actions>
        <Button @click="showForm = true">+ Neue Gruppe</Button>
      </template>
    </AppPrototypePageHeader>
    <Dialog v-model:open="showForm">
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>Neue Gruppe</DialogTitle>
          <DialogDescription>
            Ein Keyword gehört zur Gruppe, wenn es auf mindestens eine Regel
            passt. „exakt“ verknüpft ein einzelnes Keyword fest mit der
            Gruppe.
          </DialogDescription>
        </DialogHeader>
        <AppTrackedKeywordGroupForm
          :submitting="submitting"
          :error-message="errorMessage"
          @submit="onSubmit"
          @cancel="showForm = false"
        />
      </DialogContent>
    </Dialog>

    <section class="prototype-content space-y-4">
      <div v-if="data.groups.length > 0" class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <NuxtLink
          v-for="group in data.groups"
          :key="group.id"
          :to="localePath(`/project/${projectId}/serp-tracking/keywords/groups/${group.id}`)"
          class="prototype-card block p-4 hover:border-primary"
        >
          <h3 class="text-sm font-semibold">{{ group.name }}</h3>
          <p class="mt-2 text-xs text-muted-foreground">{{ group.keywordCount }} Keyword(s)</p>
          <p class="text-xs text-muted-foreground">
            Ø Position: {{ group.avgPosition === null ? "—" : group.avgPosition }}
          </p>
        </NuxtLink>
      </div>
      <div v-else class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Gruppen. Erstelle oben eine neue Gruppe.
        </p>
      </div>
    </section>
  </div>
</template>
