<script setup lang="ts">
import { displayDomain } from "~/utils/prototype-format";
import {
  deleteConfirmationTarget,
  matchesDeleteConfirmation,
} from "~/utils/project-delete-confirmation";

definePageMeta({ middleware: "auth", layout: "app", title: "Projekt" });

const route = useRoute();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const projectId = route.params.project as string;
const deleteDialogOpen = ref(false);
const deleteConfirmation = ref("");
const deletePending = ref(false);
const deleteError = ref("");

/* The same project list the sidebar's property switcher shows. */
const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);
const confirmationTarget = computed(() =>
  deleteConfirmationTarget(
    project.value
      ? {
          domain: project.value.domain
            ? displayDomain(project.value.domain)
            : "",
          name: project.value.name,
        }
      : null,
    projectId,
  ),
);

const property = computed(
  () =>
    project.value?.name ||
    (project.value?.domain ? displayDomain(project.value.domain) : projectId),
);

const canDeleteProject = computed(
  () =>
    matchesDeleteConfirmation(
      deleteConfirmation.value,
      confirmationTarget.value,
    ) && !deletePending.value,
);

const openDeleteDialog = () => {
  deleteConfirmation.value = "";
  deleteError.value = "";
  deleteDialogOpen.value = true;
};

const closeDeleteDialog = () => {
  if (deletePending.value) return;
  deleteDialogOpen.value = false;
  deleteConfirmation.value = "";
  deleteError.value = "";
};

const copyProjectId = async () => {
  try {
    await navigator.clipboard.writeText(projectId);
    $toast.success("Project-ID kopiert");
  } catch {
    $toast.error("Project-ID konnte nicht kopiert werden.");
  }
};

const deleteProject = async () => {
  if (!canDeleteProject.value) return;

  deletePending.value = true;
  deleteError.value = "";

  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: "DELETE",
    });
    await navigateTo(localePath("/dashboard"));
  } catch (error) {
    const message =
      error && typeof error === "object" && "data" in error
        ? (error as { data?: { message?: string } }).data?.message
        : undefined;
    deleteError.value = message ?? "Projekt konnte nicht gelöscht werden.";
  } finally {
    deletePending.value = false;
  }
};

const deletedData = [
  "Search-Console-Daten",
  "SERP-Keywords mit Verlauf",
  "Gruppen und Seiten",
  "Notizen",
  "Einstellungen",
];
</script>

<template>
  <div class="space-y-6" data-settings-project>
    <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
      Projekt
    </h2>

    <RhCard title="Projekt-ID" subtitle="Für MCP-Clients und Exporte.">
      <div class="mt-4 flex items-center gap-2">
        <Input
          id="project-id"
          :model-value="projectId"
          readonly
          aria-label="Projekt-ID"
          class="max-w-md font-mono"
        />
        <Button type="button" variant="outline" @click="copyProjectId">
          <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
          Kopieren
        </Button>
      </div>

      <div
        class="mt-6 flex flex-col gap-4 border-t border-line-soft pt-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <p class="text-[15px] font-medium text-fg">Projekt löschen</p>
          <p class="mt-0.5 text-sm text-fg-2">
            Entfernt alle Daten dieses Projekts endgültig.
          </p>
        </div>
        <AppCapabilityGate capability="project.delete" label="Projekt löschen">
          <Button
            type="button"
            class="bg-red-bg text-red shadow-none hover:bg-red-bg/70"
            data-delete-project
            @click="openDeleteDialog"
          >
            <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
            Projekt löschen
          </Button>
        </AppCapabilityGate>
      </div>
    </RhCard>

    <AppWeeklyReportCard :project-id="projectId" :property="property" />

    <div
      v-if="deleteDialogOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      @click.self="closeDeleteDialog"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        class="w-full max-w-md rounded-xl bg-card p-6 shadow-card ring-1 ring-line"
      >
        <h2
          id="delete-project-title"
          class="font-serif text-[22px] leading-tight font-normal text-fg"
        >
          {{ confirmationTarget }} löschen?
        </h2>
        <p class="mt-2 text-sm text-fg-2">
          Diese Daten werden endgültig entfernt. Laufendes SERP-Tracking endet
          sofort.
        </p>
        <ul class="mt-4 divide-y divide-line-soft border-y border-line-soft">
          <li v-for="item in deletedData" :key="item" class="py-2 text-sm">
            {{ item }}
          </li>
        </ul>

        <div class="mt-5 space-y-2">
          <label
            for="delete-project-confirmation"
            class="block text-sm text-fg-2"
          >
            Tippe
            <span class="font-mono text-fg">{{ confirmationTarget }}</span>
            zur Bestätigung
          </label>
          <Input
            id="delete-project-confirmation"
            v-model="deleteConfirmation"
            :disabled="deletePending"
            :placeholder="confirmationTarget"
            autocomplete="off"
            @keydown.enter.prevent="deleteProject"
          />
        </div>
        <p v-if="deleteError" class="mt-3 text-sm text-destructive">
          {{ deleteError }}
        </p>

        <div class="mt-6 flex justify-end gap-2">
          <Button
            variant="ghost"
            :disabled="deletePending"
            @click="closeDeleteDialog"
          >
            Abbrechen
          </Button>
          <Button
            variant="destructive"
            :loading="deletePending"
            :disabled="!canDeleteProject"
            @click="deleteProject"
          >
            Endgültig löschen
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
