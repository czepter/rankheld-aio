<script setup lang="ts">
import { displayDomain } from "~/utils/prototype-format";
import {
  deleteConfirmationTarget,
  matchesDeleteConfirmation,
} from "~/utils/project-delete-confirmation";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "settingsNav.project",
});

const route = useRoute();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t } = useI18n();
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
    $toast.success(t("projectSettings.idCopied"));
  } catch {
    $toast.error(t("projectSettings.idCopyFailed"));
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
    deleteError.value = message ?? t("projectSettings.deleteFailed");
  } finally {
    deletePending.value = false;
  }
};

const deletedData = [
  "searchConsole",
  "serpKeywords",
  "groupsAndPages",
  "notes",
  "settings",
];
</script>

<template>
  <div class="space-y-6" data-settings-project>
    <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
      {{ t("settingsNav.project") }}
    </h2>

    <RhCard
      :title="t('projectSettings.id')"
      :subtitle="t('projectSettings.idHint')"
    >
      <div class="mt-4 flex items-center gap-2">
        <Input
          id="project-id"
          :model-value="projectId"
          readonly
          :aria-label="t('projectSettings.id')"
          class="max-w-md font-mono"
        />
        <Button type="button" variant="outline" @click="copyProjectId">
          <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
          {{ t("account.mcp.copy") }}
        </Button>
      </div>

      <div
        class="mt-6 flex flex-col gap-4 border-t border-line-soft pt-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <p class="text-[15px] font-medium text-fg">
            {{ t("projectSettings.delete") }}
          </p>
          <p class="mt-0.5 text-sm text-fg-2">
            {{ t("projectSettings.deleteHint") }}
          </p>
        </div>
        <AppCapabilityGate
          capability="project.delete"
          :label="t('projectSettings.delete')"
        >
          <Button
            type="button"
            class="bg-red-bg text-red shadow-none hover:bg-red-bg/70"
            data-delete-project
            @click="openDeleteDialog"
          >
            <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
            {{ t("projectSettings.delete") }}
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
          {{ t("projectSettings.deleteTitle", { target: confirmationTarget }) }}
        </h2>
        <p class="mt-2 text-sm text-fg-2">
          {{ t("projectSettings.deleteText") }}
        </p>
        <ul class="mt-4 divide-y divide-line-soft border-y border-line-soft">
          <li v-for="item in deletedData" :key="item" class="py-2 text-sm">
            {{ t(`projectSettings.deletedData.${item}`) }}
          </li>
        </ul>

        <div class="mt-5 space-y-2">
          <label
            for="delete-project-confirmation"
            class="block text-sm text-fg-2"
          >
            <i18n-t keypath="projectSettings.confirmType" scope="global">
              <template #target>
                <span class="font-mono text-fg">{{ confirmationTarget }}</span>
              </template>
            </i18n-t>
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
            {{ t("members.cancel") }}
          </Button>
          <Button
            variant="destructive"
            :loading="deletePending"
            :disabled="!canDeleteProject"
            @click="deleteProject"
          >
            {{ t("projectSettings.deleteConfirm") }}
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
