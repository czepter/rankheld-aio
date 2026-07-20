<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Competitors" });

type CompetitorDto = {
  id: string;
  domain: string;
  label: string | null;
  avgPosition: number | null;
  visibilityPct: number;
  overlapCount: number;
};
type Suggestion = { domain: string; occurrenceCount: number };

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const { data, refresh } = await useAsyncData(
  `tracked-competitors:${projectId}`,
  () => $fetch<{ competitors: CompetitorDto[] }>(`/api/projects/${encodeURIComponent(projectId)}/competitors`),
  { default: () => ({ competitors: [] }) },
);

const { data: suggestionsData, refresh: refreshSuggestions } = await useAsyncData(
  `tracked-competitors-suggestions:${projectId}`,
  () => $fetch<{ suggestions: Suggestion[] }>(`/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions`),
  { default: () => ({ suggestions: [] }) },
);

const domainInput = ref("");
const labelInput = ref("");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

const addDialogOpen = ref(false);

async function addCompetitor(domain: string, label?: string) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/competitors`, {
      method: "POST",
      body: { domain, label },
    });
    domainInput.value = "";
    labelInput.value = "";
    addDialogOpen.value = false;
    await Promise.all([refresh(), refreshSuggestions()]);
  } catch {
    errorMessage.value = "Hinzufügen fehlgeschlagen.";
  } finally {
    submitting.value = false;
  }
}

async function removeCompetitor(competitor: CompetitorDto) {
  await $fetch(`/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitor.id)}`, {
    method: "DELETE",
  });
  await refresh();
}

async function declineSuggestion(suggestion: Suggestion) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions/${encodeURIComponent(suggestion.domain)}/decline`,
    { method: "POST" },
  );
  await refreshSuggestions();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Competitors" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Competitors" :crumbs="crumbs">
      <template #actions>
        <Dialog v-model:open="addDialogOpen">
          <DialogTrigger as-child>
            <Button>
              <Icon name="lucide:plus" class="size-4" />
              Konkurrent hinzufügen
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Konkurrenten hinzufügen</DialogTitle>
              <DialogDescription>Domain eines Wettbewerbers eintragen, um dessen Rankings mitzuverfolgen.</DialogDescription>
            </DialogHeader>
            <div class="space-y-3">
              <div class="space-y-1">
                <label for="competitor-domain" class="text-xs font-medium">Domain</label>
                <input
                  id="competitor-domain"
                  v-model="domainInput"
                  type="text"
                  placeholder="konkurrent.de"
                  class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                />
              </div>
              <div class="space-y-1">
                <label for="competitor-label" class="text-xs font-medium">Label (optional)</label>
                <input
                  id="competitor-label"
                  v-model="labelInput"
                  type="text"
                  class="h-8 w-full rounded-sm border border-border bg-secondary px-3 text-sm"
                />
              </div>
              <p v-if="errorMessage" class="text-xs text-destructive">{{ errorMessage }}</p>
            </div>
            <DialogFooter>
              <Button variant="outline" @click="addDialogOpen = false">Abbrechen</Button>
              <Button :disabled="submitting || !domainInput.trim()" @click="addCompetitor(domainInput, labelInput || undefined)">
                {{ submitting ? "Wird hinzugefügt…" : "Hinzufügen" }}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-6">
      <div v-if="suggestionsData.suggestions.length > 0" class="prototype-card space-y-2 p-4">
        <h2 class="text-sm font-semibold">Vorgeschlagene Konkurrenten</h2>
        <ul class="divide-y divide-border">
          <li
            v-for="s in suggestionsData.suggestions"
            :key="s.domain"
            class="flex items-center justify-between py-2 text-sm"
          >
            <span>{{ s.domain }} <span class="text-xs text-muted-foreground">({{ s.occurrenceCount }} Treffer)</span></span>
            <span class="flex gap-2">
              <Button size="sm" @click="addCompetitor(s.domain)">Hinzufügen</Button>
              <Button variant="outline" size="sm" @click="declineSuggestion(s)">Ablehnen</Button>
            </span>
          </li>
        </ul>
      </div>

      <div class="prototype-card overflow-hidden">
        <table v-if="data.competitors.length > 0" class="w-full text-sm">
          <thead>
            <tr class="border-b border-border text-left text-xs text-muted-foreground">
              <th class="px-4 py-2">Domain</th>
              <th class="px-4 py-2">Label</th>
              <th class="px-4 py-2 text-right">Ø-Position</th>
              <th class="px-4 py-2 text-right">Sichtbarkeit</th>
              <th class="px-4 py-2 text-right">Overlap</th>
              <th class="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in data.competitors" :key="c.id" class="border-b border-border last:border-0">
              <td class="px-4 py-2 font-medium">{{ c.domain }}</td>
              <td class="px-4 py-2 text-muted-foreground">{{ c.label ?? "—" }}</td>
              <td class="px-4 py-2 text-right">{{ c.avgPosition ?? "—" }}</td>
              <td class="px-4 py-2 text-right">{{ c.visibilityPct }}%</td>
              <td class="px-4 py-2 text-right">{{ c.overlapCount }}</td>
              <td class="px-4 py-2">
                <Button variant="outline" size="sm" @click="removeCompetitor(c)">Entfernen</Button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Competitors. Wettbewerber-Tracking folgt in Kürze.
        </p>
      </div>
    </section>
  </div>
</template>
