<script setup lang="ts">
import type { TableCellValue } from "~/utils/prototype-data-table-sort";
import { formatInt } from "~/utils/prototype-format";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Properties",
});

const { projects } = await useProjectData();

const search = ref("");
const localePath = useLocalePath();
const router = useRouter();
const { $toast } = useNuxtApp();
const showCreateForm = ref(false);
const createLoading = ref(false);
const newProjectUrl = ref("");
const newProjectName = ref("");

const filteredProjects = computed(() => {
  const query = search.value.trim().toLowerCase();

  if (!query) {
    return projects.value;
  }

  return projects.value.filter((project) =>
    project.domain.toLowerCase().includes(query),
  );
});

const formatVerifiedAt = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);

  if (!match) {
    return value;
  }

  const [, year, month, day] = match;

  return `${day}.${month}.${year}`;
};

const formatProjectMetric = (
  project: (typeof projects.value)[number],
  key: "clicks" | "impressions",
) => (project.status === "pending" ? "—" : formatInt(project[key]));

const projectRows = computed(() =>
  filteredProjects.value.map((project) => {
    const statusDetails = projectStatus(project);

    return {
      domain: project.domain,
      type: project.propertyType ?? "Domain",
      status: statusDetails.label,
      statusClass: statusDetails.class,
      clicks: formatProjectMetric(project, "clicks"),
      impressions: formatProjectMetric(project, "impressions"),
      crawled: formatVerifiedAt(project.verifiedAt),
      action: project.actionLabel ?? "Öffnen",
      to: localePath(`/project/${project.id}`),
    };
  }),
);

const projectColumns = [
  { key: "domain", label: "Domain" },
  { key: "type", label: "Typ" },
  { key: "status", label: "Status" },
  { key: "clicks", label: "Klicks (30 Tage)", align: "right" as const },
  {
    key: "impressions",
    label: "Impressionen (30 Tage)",
    align: "right" as const,
  },
  { key: "crawled", label: "Zuletzt gecrawlt" },
  { key: "action", label: "Aktion", align: "right" as const },
];

const rowDestination = (row: Record<string, TableCellValue>) =>
  typeof row.to === "string" ? row.to : undefined;

const projectCellContentClass = (
  row: Record<string, TableCellValue>,
  key: string,
) =>
  key === "status" && typeof row["statusClass"] === "string"
    ? `inline-flex rounded-sm border px-2 py-1 text-xs font-medium ${row["statusClass"]}`
    : undefined;

const projectStatus = (project: (typeof projects.value)[number]) =>
  project.status === "pending"
    ? {
        label: "Ausstehend",
        class: "border-warning/30 bg-warning/10 text-warning",
      }
    : {
        label: "Verifiziert",
        class:
          "border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] text-success",
      };

const createProject = async () => {
  createLoading.value = true;
  try {
    const result = await $fetch<{ project: { id: string } }>("/api/projects", {
      method: "POST",
      body: {
        rootUrl: newProjectUrl.value,
        name: newProjectName.value || undefined,
      },
    });
    await router.push(localePath(`/project/${result.project.id}`));
  } catch (error) {
    $toast.error("Property konnte nicht erstellt werden", {
      description:
        error instanceof Error ? error.message : "Bitte prüfe die Domain.",
    });
  } finally {
    createLoading.value = false;
  }
};
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Properties" />

    <div class="prototype-content">
      <div
        class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="relative w-full sm:max-w-xs">
          <Icon
            name="lucide:search"
            class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            v-model="search"
            type="text"
            aria-label="Domain suchen"
            placeholder="Domain suchen"
            class="h-9 w-full rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
        </div>

        <Button
          size="sm"
          class="text-xs"
          @click="showCreateForm = !showCreateForm"
        >
          <Icon name="lucide:plus" class="mr-1 size-3.5" aria-hidden="true" />
          Property hinzufügen
        </Button>
      </div>

      <form
        v-if="showCreateForm"
        class="mb-4 grid gap-3 rounded-md border border-border bg-card p-4 md:grid-cols-[1fr_1fr_auto]"
        @submit.prevent="createProject"
      >
        <Input
          v-model="newProjectUrl"
          type="text"
          placeholder="https://example.com"
          required
          aria-label="Property URL"
        />
        <Input
          v-model="newProjectName"
          type="text"
          placeholder="Name optional"
          aria-label="Property Name"
        />
        <Button type="submit" :loading="createLoading"> Erstellen </Button>
      </form>

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="projectColumns"
          :rows="projectRows"
          :cell-content-class="
            (row, column) => projectCellContentClass(row, column.key)
          "
          :row-to="rowDestination"
        />
      </div>
    </div>
  </div>
</template>
