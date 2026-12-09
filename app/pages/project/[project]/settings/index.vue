<script setup lang="ts">
import type { OwnProfilesResponse } from "~~/shared/types/own-profiles";
import { normalizeOwnProfileUrl } from "~~/shared/utils/own-profiles";

definePageMeta({ middleware: "auth", layout: "app", title: "Einstellungen" });

const route = useRoute();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const { t } = useI18n();
const projectId = route.params.project as string;
const deleteDialogOpen = ref(false);
const deleteConfirmation = ref("");
const deletePending = ref(false);
const deleteError = ref("");

const crumbs = computed(() => [
  { label: "Übersicht", to: localePath(`/project/${projectId}`) },
  { label: "Project Settings" },
]);

const settingsCards = computed(() => [
  {
    title: "Syncs",
    icon: "lucide:refresh-cw",
    to: localePath(`/project/${projectId}/settings/syncs`),
  },
]);

const { data: serpDefaults } = await useAsyncData(
  `serp-defaults:${projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/serp-defaults`,
      import.meta.server ? { headers: useRequestHeaders(["cookie"]) } : {},
    ),
);
const defaultLocationCode = ref<number | null>(null);
const defaultLanguageCode = ref<string | null>(null);
watch(
  serpDefaults,
  (defaults) => {
    if (!defaults) return;
    defaultLocationCode.value = defaults.defaultSerpLocationCode;
    defaultLanguageCode.value = defaults.defaultSerpLanguageCode;
  },
  { immediate: true },
);
const serpDefaultsSaving = ref(false);
async function saveSerpDefaults() {
  serpDefaultsSaving.value = true;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/serp-defaults`,
      {
        method: "PATCH",
        body: {
          locationCode: defaultLocationCode.value,
          languageCode: defaultLanguageCode.value,
        },
      },
    );
    $toast.success("SERP-Standardwerte gespeichert");
  } catch {
    $toast.error("Speichern fehlgeschlagen");
  } finally {
    serpDefaultsSaving.value = false;
  }
}

/* Own profiles: results on these addresses count as "you" in every SERP. */
const ownProfilesUrl = `/api/projects/${encodeURIComponent(projectId)}/own-profiles`;
const { data: ownProfiles, refresh: refreshOwnProfiles } = await useAsyncData(
  `own-profiles:${projectId}`,
  () =>
    $fetch<OwnProfilesResponse>(ownProfilesUrl, {
      query: { details: "1" },
      ...(import.meta.server ? { headers: useRequestHeaders(["cookie"]) } : {}),
    }),
);
const profileUrls = ref<string[]>([]);
const profileSuggestions = computed(() => ownProfiles.value?.suggestions ?? []);
const profileStatByUrl = computed(
  () => new Map((ownProfiles.value?.stats ?? []).map((s) => [s.url, s])),
);
watch(
  ownProfiles,
  (data) => {
    if (data) profileUrls.value = [...data.urls];
  },
  { immediate: true },
);
/* Stats and suggestions follow the saved list, so every change re-reads them. */
async function reloadOwnProfiles() {
  try {
    await refreshOwnProfiles();
  } catch {
    /* The list was saved; stale stats are harmless. */
  }
}
const profileInput = ref("");
const profileError = ref("");
const profileSaved = ref("");
const profileSaving = ref(false);

const putProfiles = (urls: string[]) =>
  $fetch<{ urls: string[] }>(ownProfilesUrl, {
    method: "PUT",
    body: { urls },
  });

async function addProfile() {
  const input = profileInput.value.trim();
  if (!input || profileSaving.value) return;
  profileError.value = "";
  profileSaved.value = "";
  profileSaving.value = true;
  try {
    const before = profileUrls.value;
    const saved = await putProfiles([...before, input]);
    const added = saved.urls.find((url) => !before.includes(url));
    profileUrls.value = saved.urls;
    if (added) {
      profileSaved.value = t("ownProfiles.saved", { url: added });
      profileInput.value = "";
      await reloadOwnProfiles();
      return;
    }
    /* Nothing new came back: already there, or not a profile address. */
    const normalized = normalizeOwnProfileUrl(input)?.toLowerCase();
    const known = before.some((url) => url.toLowerCase() === normalized);
    profileError.value = t(
      known ? "ownProfiles.duplicate" : "ownProfiles.invalid",
    );
  } catch {
    $toast.error(t("ownProfiles.error"));
  } finally {
    profileSaving.value = false;
  }
}

async function removeProfile(url: string) {
  if (profileSaving.value) return;
  profileError.value = "";
  profileSaved.value = "";
  profileSaving.value = true;
  try {
    const saved = await putProfiles(profileUrls.value.filter((u) => u !== url));
    profileUrls.value = saved.urls;
    await reloadOwnProfiles();
  } catch {
    $toast.error(t("ownProfiles.error"));
  } finally {
    profileSaving.value = false;
  }
}

async function adoptSuggestion(url: string) {
  if (profileSaving.value) return;
  profileError.value = "";
  profileSaved.value = "";
  profileSaving.value = true;
  try {
    const saved = await putProfiles([...profileUrls.value, url]);
    profileUrls.value = saved.urls;
    await reloadOwnProfiles();
  } catch {
    $toast.error(t("ownProfiles.error"));
  } finally {
    profileSaving.value = false;
  }
}

const canDeleteProject = computed(
  () => deleteConfirmation.value === projectId && !deletePending.value,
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
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Project Settings" :crumbs="crumbs" />

    <section class="prototype-content space-y-6">
      <div class="grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-2">
        <NuxtLink
          v-for="card in settingsCards"
          :key="card.to"
          :to="card.to"
          class="prototype-card block p-4 transition-colors hover:border-primary/60"
        >
          <div class="flex items-start gap-3">
            <span
              class="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-primary"
            >
              <Icon :name="card.icon" class="size-4" aria-hidden="true" />
            </span>
            <span>
              <span class="block text-sm font-semibold text-foreground">
                {{ card.title }}
              </span>
            </span>
          </div>
        </NuxtLink>
      </div>

      <div class="max-w-3xl border-t border-border pt-6">
        <div class="prototype-card overflow-hidden">
          <div class="border-b border-border px-4 py-3">
            <h2 class="text-sm font-semibold">
              SERP-Rank-Tracking: Standardwerte
            </h2>
            <p class="mt-1 text-sm text-muted-foreground">
              Land/Sprache, die neue Keywords standardmäßig verwenden, falls
              beim Hinzufügen nichts anderes gewählt wird.
            </p>
          </div>
          <div class="space-y-4 p-4">
            <AppSerpLocationPicker
              v-model:location-code="defaultLocationCode"
              v-model:language-code="defaultLanguageCode"
            />
            <Button :disabled="serpDefaultsSaving" @click="saveSerpDefaults">
              {{ serpDefaultsSaving ? "Speichert…" : "Speichern" }}
            </Button>
          </div>
        </div>
      </div>

      <div class="max-w-3xl border-t border-border pt-6">
        <div class="prototype-card overflow-hidden" data-own-profiles>
          <div class="border-b border-border px-4 py-3">
            <h2 class="text-sm font-semibold">{{ t("ownProfiles.title") }}</h2>
            <p class="mt-1 text-sm text-muted-foreground">
              {{ t("ownProfiles.description") }}
            </p>
          </div>
          <div class="space-y-4 p-4">
            <ul
              v-if="profileUrls.length > 0"
              class="divide-y divide-border text-sm"
            >
              <li
                v-for="url in profileUrls"
                :key="url"
                class="flex items-center justify-between gap-3 py-2"
              >
                <span class="min-w-0">
                  <span class="block truncate font-mono text-xs">{{
                    url
                  }}</span>
                  <span
                    v-if="profileStatByUrl.get(url)"
                    class="block text-xs text-muted-foreground"
                    data-profile-stat
                  >
                    {{
                      profileStatByUrl.get(url)!.serpCount > 0
                        ? t(
                            "ownProfiles.stat",
                            {
                              count: profileStatByUrl.get(url)!.serpCount,
                              rank: profileStatByUrl.get(url)!.bestRank,
                            },
                            profileStatByUrl.get(url)!.serpCount,
                          )
                        : t("ownProfiles.statNone")
                    }}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  :disabled="profileSaving"
                  :aria-label="t('ownProfiles.removeLabel', { url })"
                  @click="removeProfile(url)"
                >
                  {{ t("ownProfiles.remove") }}
                </Button>
              </li>
            </ul>
            <p v-else class="text-sm text-muted-foreground">
              {{ t("ownProfiles.empty") }}
            </p>
            <AppSerpStatusLine
              v-for="suggestion in profileSuggestions"
              :key="suggestion.url"
              tone="info"
              class="!mb-0"
              data-profile-suggestion
            >
              {{ t("ownProfiles.found") }}
              <strong class="font-semibold">{{ suggestion.url }}</strong>
              {{ t("ownProfiles.inSerps", suggestion.serpCount) }},
              {{
                t(
                  suggestion.matchedIn === "title"
                    ? "ownProfiles.titleContains"
                    : "ownProfiles.addressContains",
                  { text: suggestion.matchedText },
                )
              }}
              <template #action>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  :disabled="profileSaving"
                  @click="adoptSuggestion(suggestion.url)"
                >
                  {{ t("ownProfiles.adopt") }}
                </Button>
              </template>
            </AppSerpStatusLine>
            <form
              class="flex flex-col gap-2 sm:flex-row"
              @submit.prevent="addProfile"
            >
              <Input
                v-model="profileInput"
                class="sm:max-w-sm"
                :aria-label="t('ownProfiles.inputLabel')"
                :placeholder="t('ownProfiles.placeholder')"
                :disabled="profileSaving"
                autocomplete="off"
              />
              <Button
                type="submit"
                :disabled="profileSaving || profileInput.trim() === ''"
              >
                {{
                  profileSaving ? t("ownProfiles.adding") : t("ownProfiles.add")
                }}
              </Button>
            </form>
            <p
              v-if="profileError"
              role="alert"
              class="text-sm text-destructive"
            >
              {{ profileError }}
            </p>
            <p v-else-if="profileSaved" class="text-sm text-muted-foreground">
              {{ profileSaved }}
            </p>
          </div>
        </div>
      </div>

      <div class="max-w-3xl border-t border-border pt-6">
        <div class="prototype-card overflow-hidden border-destructive/40">
          <div class="border-b border-border px-4 py-3">
            <div class="flex items-center gap-3">
              <span
                class="flex size-9 shrink-0 items-center justify-center rounded-md bg-destructive/15 text-destructive"
              >
                <Icon
                  name="lucide:triangle-alert"
                  class="size-5"
                  aria-hidden="true"
                />
              </span>
              <div>
                <h2 class="text-sm font-semibold">Projekt löschen</h2>
              </div>
            </div>
          </div>
          <div
            class="flex flex-col gap-4 p-4 md:flex-row md:items-center md:justify-between"
          >
            <p class="max-w-xl text-sm text-muted-foreground">
              Diese Aktion löscht importierte Search-Console-Daten, Gruppen,
              Seiten, Notizen und Einstellungen dauerhaft.
            </p>
            <Button variant="destructive" @click="openDeleteDialog">
              <Icon name="lucide:trash-2" class="size-4" aria-hidden="true" />
              Projekt löschen
            </Button>
          </div>
        </div>
      </div>
    </section>

    <div
      v-if="deleteDialogOpen"
      class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      @click.self="closeDeleteDialog"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        class="w-full max-w-md rounded-md border border-border bg-background shadow-xl"
      >
        <div class="border-b border-border px-5 py-4">
          <div class="flex items-center gap-3">
            <span
              class="flex size-9 items-center justify-center rounded-md bg-destructive/15 text-destructive"
            >
              <Icon
                name="lucide:triangle-alert"
                class="size-5"
                aria-hidden="true"
              />
            </span>
            <div class="min-w-0">
              <h2 id="delete-project-title" class="text-sm font-semibold">
                Projekt löschen
              </h2>
              <p class="mt-1 truncate text-xs text-muted-foreground">
                {{ projectId }}
              </p>
            </div>
          </div>
        </div>

        <div class="space-y-4 px-5 py-4 text-sm text-muted-foreground">
          <p>
            Dadurch wird dieses Projekt dauerhaft gelöscht. Importierte
            Search-Console-Daten, Gruppen, Seiten, Notizen und Einstellungen
            werden entfernt.
          </p>
          <div class="space-y-2">
            <label
              for="delete-project-confirmation"
              class="block text-sm font-medium text-foreground"
            >
              Project-ID zur Bestätigung eingeben
            </label>
            <Input
              id="delete-project-confirmation"
              v-model="deleteConfirmation"
              :disabled="deletePending"
              :placeholder="projectId"
              autocomplete="off"
            />
          </div>
          <div class="grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
            <div class="space-y-2">
              <label
                for="delete-project-copy"
                class="block text-sm font-medium text-foreground"
              >
                Project-ID kopieren
              </label>
              <Input
                id="delete-project-copy"
                :model-value="projectId"
                readonly
              />
            </div>
            <Button
              type="button"
              variant="outline"
              :disabled="deletePending"
              @click="copyProjectId"
            >
              <Icon name="lucide:copy" class="size-4" aria-hidden="true" />
              Kopieren
            </Button>
          </div>
          <p v-if="deleteError" class="text-destructive">
            {{ deleteError }}
          </p>
        </div>

        <div class="flex justify-end gap-2 border-t border-border px-5 py-4">
          <Button
            variant="outline"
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
            Projekt löschen
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
