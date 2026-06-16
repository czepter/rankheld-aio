<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: false,
  title: "GSC-Property auswählen",
});

type GscSite = {
  siteUrl: string;
  permissionLevel: string;
  propertyType: string;
  verified: boolean;
};

const route = useRoute();
const router = useRouter();
const { $toast } = useNuxtApp();
const localePath = useLocalePath();

const projectId = route.params.project as string;
const connectionId = computed(() => Number(route.query.connectionId));
const isOnboarding = computed(() => route.query.onboarding === "1");
const returnTo = computed(() =>
  route.query.returnTo === "settings-syncs" ? "settings-syncs" : "",
);
const returnPath = computed(() =>
  returnTo.value === "settings-syncs"
    ? localePath(`/project/${projectId}/settings/syncs`)
    : localePath(`/project/${projectId}`),
);
const crumbs = computed(() =>
  returnTo.value === "settings-syncs"
    ? [
        {
          label: "Project Settings",
          to: localePath(`/project/${projectId}/settings`),
        },
        {
          label: "Syncs",
          to: localePath(`/project/${projectId}/settings/syncs`),
        },
        { label: "GSC-Property auswählen" },
      ]
    : [
        { label: "Performance", to: localePath(`/project/${projectId}`) },
        { label: "GSC-Property auswählen" },
      ],
);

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
        reconnect: returnTo.value === "settings-syncs",
      },
    });
    $toast.success(
      isOnboarding.value
        ? "Einrichtung abgeschlossen. Sync wurde gestartet."
        : "GSC-Property verbunden. Sync wurde gestartet.",
    );
    await router.push(returnPath.value);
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
  <AppGscPropertySelectOnboarding
    v-if="isOnboarding"
    v-model:backfill-months="backfillMonths"
    v-model:selected-site-url="selectedSiteUrl"
    :error="error"
    :loading="loading"
    :pending="pending"
    :return-path="returnPath"
    :verified-sites="verifiedSites"
    @submit="connectSelectedProperty"
  />
  <div
    v-else
    class="grid min-h-screen overflow-x-hidden"
    style="
      grid-template-columns: 240px minmax(0, 1fr);
      grid-template-rows: 56px minmax(0, 1fr);
      grid-template-areas: &quot;topbar topbar&quot; &quot;sidebar main&quot;;
    "
  >
    <AppTopbar style="grid-area: topbar" />
    <AppSidebar style="grid-area: sidebar" />
    <main
      style="grid-area: main"
      class="min-h-[calc(100vh-56px)] min-w-0 overflow-x-hidden overflow-y-auto bg-background"
    >
      <AppGscPropertySelectApp
        v-model:backfill-months="backfillMonths"
        v-model:selected-site-url="selectedSiteUrl"
        :crumbs="crumbs"
        :error="error"
        :loading="loading"
        :pending="pending"
        :return-path="returnPath"
        :verified-sites="verifiedSites"
        @submit="connectSelectedProperty"
      />
    </main>
  </div>
</template>
