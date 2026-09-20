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
const view = ref<"cards" | "table">("cards");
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

const verifiedCount = computed(
  () => projects.value.filter((project) => project.status !== "pending").length,
);

const pendingCount = computed(
  () => projects.value.length - verifiedCount.value,
);

const formatVerifiedAt = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);

  if (!match) {
    return value;
  }

  const [, year, month, day] = match;

  return `${day}.${month}.${year}`;
};

const isPending = (project: (typeof projects.value)[number]) =>
  project.status === "pending";

const formatProjectMetric = (
  project: (typeof projects.value)[number],
  key: "clicks" | "impressions",
) => (isPending(project) ? "—" : formatInt(project[key]));

const projectStatus = (project: (typeof projects.value)[number]) =>
  isPending(project)
    ? {
        label: "Ausstehend",
        class: "border-warning/30 bg-warning/10 text-warning",
      }
    : {
        label: "Verifiziert",
        class: "border-success/30 bg-success/10 text-success",
      };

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
      crawled: isPending(project)
        ? "noch nicht gecrawlt"
        : formatVerifiedAt(project.verifiedAt),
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
    ? `inline-flex rounded-sm border px-2 py-0.5 text-xs font-medium ${row["statusClass"]}`
    : undefined;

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

/**
 * What needs attention, so the list answers "where do I go first?" rather
 * than only "what do I have?". An empty list of flags is a result too, and
 * says so; a property with no rollup yet shows nothing rather than zeroes.
 */
const flagsFor = (project: (typeof projects.value)[number]) => {
  const signals = project.signals;

  if (!signals) return [];

  return [
    {
      key: "http",
      count: signals.httpErrors,
      label: "HTTP-Fehler",
      class: "border-destructive/30 bg-destructive/10 text-destructive",
    },
    {
      key: "cwv",
      count: signals.cwvPoor,
      label: "CWV schlecht",
      class: "border-warning/30 bg-warning/10 text-warning",
    },
    {
      key: "sitemap",
      count: signals.sitemapMissing,
      label: "nicht in Sitemap",
      class: "border-src-gsc/30 bg-src-gsc/10 text-src-gsc",
    },
  ].filter((flag) => flag.count > 0);
};

const viewClass = (active: boolean) => [
  "rounded-[2px] px-2.5 py-1 text-xs font-medium transition-colors",
  active
    ? "bg-surface-raised text-foreground shadow-xs"
    : "text-muted-foreground hover:text-foreground",
];
</script>

<template>
  <div class="prototype-screen">
    <!-- The front door gets its own rhythm: the domain is the headline. -->
    <div class="px-6 pt-9">
      <div class="flex flex-wrap items-end justify-between gap-8">
        <div class="min-w-0">
          <h1 class="text-[34px] leading-none font-semibold tracking-tight">
            Properties
          </h1>
          <p class="mt-2 text-sm text-muted-foreground">
            {{ projects.length }} Properties · {{ verifiedCount }} verifiziert
            <template v-if="pendingCount">
              · {{ pendingCount }} wartet auf Bestätigung
            </template>
          </p>
        </div>
        <Button @click="showCreateDialog = true">
          <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
          Property hinzufügen
        </Button>
      </div>

      <div class="mt-6 flex flex-wrap items-center gap-3">
        <div class="relative w-full sm:max-w-xs">
          <Icon
            name="lucide:search"
            class="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            v-model="search"
            type="text"
            aria-label="Domain suchen"
            placeholder="Domain suchen"
            class="h-8 w-full rounded-sm border border-input bg-card py-1.5 pr-3 pl-8 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
        </div>

        <span class="flex-1" />

        <div
          class="inline-flex items-center gap-0.5 rounded-sm bg-muted p-0.5"
          role="group"
          aria-label="Ansicht"
        >
          <button
            type="button"
            :class="viewClass(view === 'cards')"
            :aria-pressed="view === 'cards'"
            @click="view = 'cards'"
          >
            Karten
          </button>
          <button
            type="button"
            :class="viewClass(view === 'table')"
            :aria-pressed="view === 'table'"
            @click="view = 'table'"
          >
            Tabelle
          </button>
        </div>
      </div>
    </div>

    <div class="prototype-content pt-4">
      <div v-if="view === 'cards'" class="grid gap-5 md:grid-cols-2">
        <NuxtLink
          v-for="project in filteredProjects"
          :key="project.id"
          :to="localePath(`/project/${project.id}`)"
          :class="[
            'flex flex-col overflow-hidden rounded-lg border no-underline transition-colors',
            isPending(project)
              ? 'border-dashed border-border hover:border-input'
              : 'border-border bg-card shadow-xs hover:border-input',
          ]"
        >
          <span class="px-5 pt-5 pb-4">
            <span class="flex items-start justify-between gap-3">
              <span
                :class="[
                  'min-w-0 truncate text-[22px] leading-tight font-semibold tracking-tight',
                  isPending(project)
                    ? 'text-muted-foreground'
                    : 'text-foreground',
                ]"
              >
                {{ project.domain }}
              </span>
              <span
                :class="[
                  'shrink-0 rounded-sm border px-2 py-0.5 text-xs font-medium',
                  projectStatus(project).class,
                ]"
              >
                {{ projectStatus(project).label }}
              </span>
            </span>
            <span
              class="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground"
            >
              <span>{{ project.propertyType ?? "Domain" }}</span>
              <span class="opacity-40">·</span>
              <span>
                {{
                  isPending(project)
                    ? "noch nicht gecrawlt"
                    : `gecrawlt ${formatVerifiedAt(project.verifiedAt)}`
                }}
              </span>
            </span>
          </span>

          <span
            v-if="isPending(project)"
            class="px-5 pb-4 text-xs text-muted-foreground"
          >
            Verifizierung offen. Sobald die Domain in der Search Console
            bestätigt ist, startet der erste Crawl.
          </span>
          <span
            v-else
            class="grid grid-cols-2 gap-5 border-t border-border-subtle px-5 py-4"
          >
            <span class="block">
              <span
                class="block text-[26px] font-semibold tracking-tight tabular-nums"
              >
                {{ formatProjectMetric(project, "clicks") }}
              </span>
              <span class="mt-0.5 block text-xs text-muted-foreground">
                Klicks · 30 Tage
              </span>
            </span>
            <span class="block">
              <span
                class="block text-[26px] font-semibold tracking-tight tabular-nums"
              >
                {{ formatProjectMetric(project, "impressions") }}
              </span>
              <span class="mt-0.5 block text-xs text-muted-foreground">
                Impressionen · 30 Tage
              </span>
            </span>
          </span>

          <span
            :class="[
              'mt-auto flex items-center justify-between gap-3 border-t border-border-subtle px-5 py-3.5',
              isPending(project) ? '' : 'bg-surface-2',
            ]"
          >
            <span class="flex flex-wrap gap-1.5">
              <span
                v-for="flag in flagsFor(project)"
                :key="flag.key"
                :class="[
                  'inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs font-medium',
                  flag.class,
                ]"
              >
                <b class="tabular-nums">{{ flag.count }}</b>
                {{ flag.label }}
              </span>
              <span
                v-if="project.signals && !flagsFor(project).length"
                class="text-xs text-muted-foreground"
              >
                Keine offenen Punkte
              </span>
            </span>
            <span
              class="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-muted-foreground"
            >
              {{ project.actionLabel ?? "Öffnen" }}
              <Icon name="lucide:chevron-right" class="size-3.5" />
            </span>
          </span>
        </NuxtLink>
      </div>

      <div v-else class="prototype-card overflow-hidden">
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
