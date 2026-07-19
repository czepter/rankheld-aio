<script setup lang="ts">
import { formatOptionalPosition } from "~/utils/prototype-format";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type {
  CreateTrackedKeywordsResponse,
  TrackedKeywordListResponse,
} from "~~/shared/types/serp-rankings";
import { watch, onBeforeUnmount } from "vue";

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Tracking" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const listKey = `project-tracked-keywords:${projectId}`;
const { data, refresh } = await useAsyncData(
  listKey,
  () =>
    $fetch<TrackedKeywordListResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords`,
      fetchOptions,
    ),
  { default: () => ({ keywords: [] }) },
);

const { events: projectEvents } = useProjectEvents(projectId);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    const latest = projectEvents.value.at(-1);
    if (latest?.type !== "serp-measurement-complete") return;

    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refresh();
    }, 1000);
  },
);

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "SERP-Tracking" },
]);

const keywordsInput = ref("");
const device = ref<SerpKeywordDevice>("desktop");
const submitting = ref(false);
const statusMessage = ref<string | null>(null);
const errorMessage = ref<string | null>(null);

const parsedCount = computed(
  () =>
    keywordsInput.value
      .split(/[\n,]/)
      .map((k) => k.trim())
      .filter((k) => k.length > 0).length,
);

const submit = async () => {
  const keywords = keywordsInput.value
    .split(/[\n,]/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
  if (keywords.length === 0) {
    errorMessage.value = "Bitte mindestens ein Keyword eingeben.";
    return;
  }

  submitting.value = true;
  statusMessage.value = null;
  errorMessage.value = null;
  try {
    const response = await $fetch<CreateTrackedKeywordsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords`,
      { method: "POST", body: { keywords, device: device.value } },
    );
    statusMessage.value = `${response.created} hinzugefügt, ${response.skipped} übersprungen. Erste Messung läuft.`;
    keywordsInput.value = "";
    await refresh();
  } catch {
    errorMessage.value = "Speichern fehlgeschlagen. Bitte erneut versuchen.";
  } finally {
    submitting.value = false;
  }
};

const rankingsPath = computed(() =>
  localePath(`/project/${projectId}/serp-tracking/rankings`),
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="SERP-Tracking" :crumbs="crumbs">
      <template #actions>
        <Button as="a" variant="outline" :href="rankingsPath">
          Zu den Rankings
        </Button>
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-6">
      <div class="prototype-card space-y-4 p-4">
        <div>
          <h2 class="text-sm font-semibold">Keywords hinzufügen</h2>
          <p class="mt-1 text-xs text-muted-foreground">
            Ein Keyword pro Zeile (oder kommagetrennt). Jedes Keyword wird
            täglich in der Google-SERP gemessen — unabhängig davon, ob deine
            Domain rankt.
          </p>
        </div>

        <div class="space-y-2">
          <label for="serp-keywords" class="text-xs font-medium"
            >Keywords</label
          >
          <textarea
            id="serp-keywords"
            v-model="keywordsInput"
            rows="5"
            placeholder="seo tool&#10;rank tracker&#10;keyword monitoring"
            class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
        </div>

        <div class="flex flex-wrap items-end gap-4">
          <div class="space-y-2">
            <label for="serp-device" class="text-xs font-medium">Gerät</label>
            <select
              id="serp-device"
              v-model="device"
              class="h-8 rounded-sm border border-border bg-secondary px-3 text-sm text-foreground focus:border-primary focus:outline-none"
            >
              <option value="desktop">Desktop</option>
              <option value="mobile">Mobil</option>
            </select>
          </div>
          <div class="ml-auto flex items-center gap-3">
            <span class="text-xs text-muted-foreground">
              {{ parsedCount }} Keyword(s)
            </span>
            <Button :disabled="submitting || parsedCount === 0" @click="submit">
              {{ submitting ? "Wird gespeichert…" : "Keywords verfolgen" }}
            </Button>
          </div>
        </div>

        <p v-if="statusMessage" class="text-xs text-up">{{ statusMessage }}</p>
        <p v-if="errorMessage" class="text-xs text-destructive">
          {{ errorMessage }}
        </p>
      </div>

      <div class="prototype-card overflow-hidden">
        <div class="border-b border-border px-4 py-3">
          <h2 class="text-sm font-semibold">
            Getrackte Keywords ({{ data.keywords.length }})
          </h2>
        </div>
        <ul v-if="data.keywords.length > 0" class="divide-y divide-border">
          <li
            v-for="keyword in data.keywords"
            :key="keyword.id"
            class="flex items-center justify-between px-4 py-2.5 text-sm"
          >
            <span class="font-medium">{{ keyword.keyword }}</span>
            <span class="flex items-center gap-4 text-xs text-muted-foreground">
              <span>{{
                keyword.device === "mobile" ? "Mobil" : "Desktop"
              }}</span>
              <span v-if="keyword.pending" class="text-primary"
                >Messung läuft</span
              >
              <span v-else
                >Rang {{ formatOptionalPosition(keyword.position) }}</span
              >
            </span>
          </li>
        </ul>
        <p v-else class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Keywords verfolgt. Füge oben welche hinzu.
        </p>
      </div>
    </section>
  </div>
</template>
