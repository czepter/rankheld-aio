<script setup lang="ts">
import { formatInt } from "~/utils/prototype-format";

definePageMeta({
  middleware: "auth",
  layout: "app",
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

const projectStatus = (project: (typeof projects.value)[number]) =>
  project.status === "pending"
    ? {
        label: "Ausstehend",
        class: "border-yellow-500/30 bg-yellow-500/10 text-yellow-300",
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
        <div class="overflow-x-auto">
          <table class="prototype-table w-full">
            <thead>
              <tr>
                <th>Domain</th>
                <th>Typ</th>
                <th>Status</th>
                <th class="text-right">Klicks (30 Tage)</th>
                <th class="text-right">Impressionen (30 Tage)</th>
                <th>Zuletzt gecrawlt</th>
                <th class="text-right">Aktion</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="project in filteredProjects"
                :key="project.id"
                class="transition-colors hover:bg-secondary/40"
              >
                <td class="font-mono text-primary/90">
                  {{ project.domain }}
                </td>
                <td>
                  <span
                    class="inline-flex items-center rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground"
                  >
                    {{ project.propertyType ?? "Domain" }}
                  </span>
                </td>
                <td>
                  <span
                    class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium"
                    :class="projectStatus(project).class"
                  >
                    {{ projectStatus(project).label }}
                  </span>
                </td>
                <td class="text-right font-mono">
                  {{ formatProjectMetric(project, "clicks") }}
                </td>
                <td class="text-right font-mono text-muted-foreground">
                  {{ formatProjectMetric(project, "impressions") }}
                </td>
                <td class="text-muted-foreground">
                  {{ formatVerifiedAt(project.verifiedAt) }}
                </td>
                <td class="text-right">
                  <NuxtLink
                    :to="localePath(`/project/${project.id}`)"
                    class="text-xs font-medium text-primary transition-colors hover:text-primary/80"
                  >
                    {{ project.actionLabel ?? "Öffnen" }}
                  </NuxtLink>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>
