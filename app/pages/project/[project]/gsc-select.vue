<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
});

type GscSite = {
  siteUrl: string;
  permissionLevel: string;
  propertyType: string;
  verified: boolean;
};

const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();

const projectId = route.params.project as string;
const connectionId = computed(() => Number(route.query.connectionId));
const isOnboarding = computed(() => route.query.onboarding === "1");

if (!Number.isInteger(connectionId.value)) {
  throw createError({ statusCode: 400, message: "Missing GSC connection" });
}

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, pending, error } = await useAsyncData(
  `gsc-sites:${connectionId.value}`,
  () =>
    $fetch<{ sites: GscSite[]; suggestedSiteUrl: string | null }>(
      `/api/gsc/connections/${connectionId.value}/sites?projectCuid=${encodeURIComponent(projectId)}`,
      fetchOptions,
    ),
  { default: () => ({ sites: [], suggestedSiteUrl: null }) },
);

const verifiedSites = computed(() =>
  data.value.sites.filter((site) => site.verified),
);

const selectedSiteUrl = ref("");
const backfillMonths = ref(3);
const loading = ref(false);

// Preselect the best-fit property (server-computed via findMatchingGscSite),
// falling back to the first verified site.
watchEffect(() => {
  if (selectedSiteUrl.value) return;
  selectedSiteUrl.value =
    data.value.suggestedSiteUrl ?? verifiedSites.value[0]?.siteUrl ?? "";
});

const selectedSite = computed(() =>
  verifiedSites.value.find((site) => site.siteUrl === selectedSiteUrl.value),
);

const connectSelectedProperty = async () => {
  if (!selectedSite.value) return;

  loading.value = true;
  try {
    await $fetch(`/api/projects/${projectId}/gsc-connect`, {
      method: "POST",
      body: {
        gscConnectionId: connectionId.value,
        propertyUrl: selectedSite.value.siteUrl,
        propertyType: selectedSite.value.propertyType,
        backfillMonths: backfillMonths.value,
      },
    });
    $toast.success(
      isOnboarding.value
        ? "Einrichtung abgeschlossen. Sync wurde gestartet."
        : "GSC-Property verbunden. Sync wurde gestartet.",
    );
    await router.push(localePath(`/project/${projectId}`));
  } catch (connectError) {
    $toast.error("GSC-Property konnte nicht verbunden werden", {
      description:
        connectError instanceof Error
          ? connectError.message
          : "Bitte versuche es erneut.",
    });
  } finally {
    loading.value = false;
  }
};
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="GSC-Property auswählen" />

    <section class="prototype-content max-w-3xl space-y-4">
      <div class="prototype-card p-5">
        <div class="mb-4 flex items-center justify-between gap-3">
          <div>
            <h1 class="text-base font-semibold text-foreground">
              Search Console Property
            </h1>
            <p class="mt-1 text-sm text-muted-foreground">
              Wähle die Property, die mit diesem Projekt synchronisiert werden
              soll.
            </p>
          </div>
          <NuxtLink
            :to="localePath(`/project/${projectId}`)"
            class="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Abbrechen
          </NuxtLink>
        </div>

        <div v-if="pending" class="py-8 text-sm text-muted-foreground">
          Properties werden geladen...
        </div>

        <div v-else-if="error" class="py-8 text-sm text-destructive">
          Properties konnten nicht geladen werden.
        </div>

        <div
          v-else-if="!verifiedSites.length"
          class="py-8 text-sm text-muted-foreground"
        >
          In diesem Google-Konto wurden keine verifizierten Search Console
          Properties gefunden.
        </div>

        <form
          v-else
          class="space-y-5"
          @submit.prevent="connectSelectedProperty"
        >
          <div class="space-y-2">
            <label class="text-xs font-medium uppercase text-muted-foreground">
              Property
            </label>
            <div class="space-y-2">
              <label
                v-for="site in verifiedSites"
                :key="site.siteUrl"
                class="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-secondary/40 px-3 py-3 transition-colors hover:bg-secondary"
                :class="
                  selectedSiteUrl === site.siteUrl
                    ? 'border-primary bg-primary/10'
                    : ''
                "
              >
                <span class="min-w-0">
                  <span
                    class="block truncate font-mono text-sm text-foreground"
                  >
                    {{ site.siteUrl }}
                  </span>
                  <span class="mt-1 block text-xs text-muted-foreground">
                    {{ site.propertyType }} · {{ site.permissionLevel }}
                  </span>
                </span>
                <input
                  v-model="selectedSiteUrl"
                  type="radio"
                  name="siteUrl"
                  :value="site.siteUrl"
                  class="size-4 accent-primary"
                />
              </label>
            </div>
          </div>

          <div class="max-w-40 space-y-2">
            <label
              for="backfill-months"
              class="text-xs font-medium uppercase text-muted-foreground"
            >
              Backfill Monate
            </label>
            <Input
              id="backfill-months"
              v-model.number="backfillMonths"
              type="number"
              min="1"
              max="16"
            />
          </div>

          <div class="flex justify-end">
            <Button type="submit" :loading="loading"> Sync starten </Button>
          </div>
        </form>
      </div>
    </section>
  </div>
</template>
