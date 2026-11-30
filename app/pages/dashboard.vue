<script setup lang="ts">
import type { UserUsageResponse } from "~~/shared/types/user-usage";
import { PROJECTS_DATA_KEY } from "~/composables/useProjectData";
import { openCreatedProject } from "~/utils/open-created-project";
import { displayDomain } from "~/utils/prototype-format";
import { propertyCard } from "~/utils/property-card";
import { sectionState, stateText } from "~/utils/section-state";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Properties",
});

const { projects, projectsStatus } = await useProjectData();
const projectsState = computed(() =>
  sectionState(projectsStatus.value, projects.value),
);

/* "Verbrauch". Fetched in the browser alone and not awaited, so it never holds
   up or breaks the list above it. */
const { data: usage, status: usageStatus } = useAsyncData(
  "user-usage",
  () => $fetch<UserUsageResponse>("/api/user/usage"),
  { server: false, default: () => null as UserUsageResponse | null },
);
const usageState = computed(() => sectionState(usageStatus.value, usage.value));
const usageRows = computed(() =>
  usageState.value === "ready"
    ? [
        {
          label: "Aktive getrackte Keywords",
          value: usage.value!.trackedKeywords.toLocaleString("de-DE"),
        },
        {
          label: "Erfasste Seiten",
          value: usage.value!.pages.toLocaleString("de-DE"),
        },
      ]
    : [],
);

const search = ref("");
const localePath = useLocalePath();
const route = useRoute();
const router = useRouter();
const { $toast } = useNuxtApp();
const showCreateDialog = ref(route.query.add === "1");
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

const cards = computed(() =>
  filteredProjects.value.map((project) => ({
    id: project.id,
    domain: displayDomain(project.domain),
    ...propertyCard(project),
  })),
);

/* An empty list is only said once the request has answered. */
const notice = computed(() => {
  if (projectsState.value !== "ready") return stateText(projectsState.value);
  if (projects.value.length === 0) return "Noch keine Property angelegt.";
  return cards.value.length === 0 ? "Keine Property passt zur Suche." : null;
});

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
    const path = localePath(`/project/${result.project.id}`);
    await openCreatedProject({
      reloadProjects: () => refreshNuxtData(PROJECTS_DATA_KEY),
      isListed: () =>
        projects.value.some((project) => project.id === result.project.id),
      open: ({ fullLoad }) =>
        fullLoad ? navigateTo(path, { external: true }) : router.push(path),
    });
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
  <div class="px-[34px] pt-[30px] pb-14">
    <RhPageHeader
      title="Properties"
      description="Deine Websites mit ihren Klicks der letzten 30 Tage und dem, was dort offen ist."
    >
      <template #actions>
        <RhSearchField v-model="search" label="Domain suchen" />
        <RhButton @click="showCreateDialog = true">
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
          Property hinzufügen
        </RhButton>
      </template>
    </RhPageHeader>

    <RhCard v-if="notice !== null" class="mt-[30px]">
      <p
        class="text-sm text-fg-2"
        :role="projectsState === 'failed' ? 'alert' : undefined"
      >
        {{ notice }}
      </p>
    </RhCard>

    <ul v-else class="mt-[30px] grid gap-[22px] md:grid-cols-2 xl:grid-cols-3">
      <li v-for="card in cards" :key="card.id" class="min-w-0">
        <!-- The whole card is the one link: no control sits inside it. -->
        <NuxtLink
          :to="
            localePath(
              card.synced
                ? `/project/${card.id}`
                : `/project/${card.id}/settings/syncs`,
            )
          "
          class="flex h-full flex-col rounded-xl px-[22px] py-5 no-underline focus-visible:outline-2 focus-visible:outline-ring"
          :class="
            card.synced
              ? 'bg-card shadow-card hover:bg-card-2'
              : 'border border-dashed border-dash hover:bg-card'
          "
        >
          <span class="flex flex-wrap items-start justify-between gap-3">
            <span
              :title="card.domain"
              class="min-w-0 truncate text-[19px] leading-tight font-medium"
              :class="card.synced ? 'text-fg' : 'text-fg-2'"
            >
              {{ card.domain }}
            </span>
            <RhChip>{{ card.chip }}</RhChip>
          </span>

          <span v-if="card.synced" class="mt-5 block">
            <span class="block text-[26px] font-medium text-fg">
              {{ card.clicks }}
            </span>
            <span class="block text-[13px] text-fg-2">Klicks, 30 Tage</span>
            <span
              v-if="card.clicksNote"
              class="mt-1 block text-[13px] text-fg-2"
            >
              {{ card.clicksNote }}
            </span>
          </span>
          <span v-else class="mt-4 block text-sm text-fg-2">
            Für diese Property gibt es noch keinen Search-Console-Sync.
          </span>

          <span
            class="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5"
          >
            <span class="flex flex-wrap gap-1.5">
              <RhChip
                v-for="flag in card.flags"
                :key="flag.key"
                :tone="flag.tone"
              >
                <b>{{ flag.count }}</b>
                {{ flag.label }}
              </RhChip>
              <span v-if="card.allClear" class="text-[13px] text-fg-2">
                Keine offenen Punkte
              </span>
            </span>
            <span
              v-if="card.synced"
              class="inline-flex items-center gap-1 text-[13px] font-medium text-fg-2"
            >
              Öffnen
              <Icon
                name="lucide:chevron-right"
                class="size-3.5"
                aria-hidden="true"
              />
            </span>
            <span
              v-else
              class="inline-flex h-[34px] items-center rounded-md bg-raised px-3.5 text-sm font-medium whitespace-nowrap text-fg"
            >
              Search Console einrichten
            </span>
          </span>
        </NuxtLink>
      </li>
    </ul>

    <RhRowList
      class="mt-12 max-w-[640px]"
      title="Verbrauch"
      subtitle="über alle Properties"
      stacked="narrow"
      :link-to="localePath('/account')"
      link-label="Konto öffnen"
    >
      <RhRow
        v-for="row in usageRows"
        :key="row.label"
        :primary="row.label"
        :value="row.value"
        wrap
      />
      <p
        v-if="usageState !== 'ready'"
        class="py-3.5 text-sm text-fg-2"
        :role="usageState === 'failed' ? 'alert' : undefined"
      >
        {{ stateText(usageState) }}
      </p>
    </RhRowList>

    <!-- One way in. The inline form was a second. -->
    <Dialog v-model:open="showCreateDialog">
      <DialogContent class="sm:max-w-[30rem]">
        <DialogHeader>
          <DialogTitle>Property hinzufügen</DialogTitle>
          <DialogDescription>
            Die Domain muss in der Search Console dieses Kontos bestätigt sein.
          </DialogDescription>
        </DialogHeader>
        <form class="grid gap-4" @submit.prevent="createProject">
          <div class="grid gap-2">
            <Label for="new-property-url">Property-URL</Label>
            <Input
              id="new-property-url"
              v-model="newProjectUrl"
              type="text"
              placeholder="https://example.com"
              required
            />
          </div>
          <div class="grid gap-2">
            <Label for="new-property-name">Anzeigename</Label>
            <Input
              id="new-property-name"
              v-model="newProjectName"
              type="text"
              placeholder="Optional — sonst die Domain"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              @click="showCreateDialog = false"
            >
              Abbrechen
            </Button>
            <Button type="submit" :loading="createLoading">Hinzufügen</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
