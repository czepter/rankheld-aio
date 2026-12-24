<script setup lang="ts">
import { GSC_BACKFILL_DEFAULT_MONTHS } from "~~/shared/utils/gsc-backfill";
import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

definePageMeta({
  middleware: "auth",
  layout: false,
  title: "gscSelect.title",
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
const { t, locale } = useI18n();

const projectId = route.params.project as string;
const connectionId = computed(() => Number(route.query.connectionId));
const isOnboarding = computed(() => route.query.onboarding === "1");
const returnTo = computed(() =>
  route.query.returnTo === "settings-syncs" ? "settings-syncs" : "",
);
const returnPath = computed(() =>
  returnTo.value === "settings-syncs"
    ? localePath(`/project/${projectId}/settings/search-console`)
    : localePath(`/project/${projectId}`),
);
const crumbs = computed(() =>
  returnTo.value === "settings-syncs"
    ? [
        {
          label: t("nav.bottom.projectSettings"),
          to: localePath(`/project/${projectId}/settings`),
        },
        {
          label: t("settingsNav.searchPerformance"),
          to: localePath(`/project/${projectId}/settings/search-console`),
        },
        { label: t("gscSelect.title") },
      ]
    : [
        {
          label: t("nav.dashboard.performance"),
          to: localePath(`/project/${projectId}`),
        },
        { label: t("gscSelect.title") },
      ],
);

if (!Number.isInteger(connectionId.value)) {
  throw createError({ statusCode: 400, message: "Missing GSC connection" });
}

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, pending, error, refresh } = await useAsyncData(
  `gsc-sites:${connectionId.value}`,
  () =>
    $fetch<{
      sites: GscSite[];
      suggestedSiteUrl: string | null;
      backfillMonths: number | null;
    }>(
      `/api/gsc/connections/${connectionId.value}/sites?projectCuid=${encodeURIComponent(projectId)}`,
      fetchOptions,
    ),
  {
    default: () => ({
      sites: [],
      suggestedSiteUrl: null,
      backfillMonths: null,
    }),
  },
);

const verifiedSites = computed(() =>
  data.value.sites.filter((site) => site.verified),
);

const selectedSiteUrl = ref("");
// The stored value on a reconnect, so connecting again never shortens it.
const backfillMonths = ref(
  data.value.backfillMonths ?? GSC_BACKFILL_DEFAULT_MONTHS,
);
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

/* The same sign-in as before, but Google asks which account to use. */
const switchAccountHref = computed(() => {
  const params = new URLSearchParams({
    projectCuid: projectId,
    selectAccount: "1",
  });
  if (isOnboarding.value) params.set("onboarding", "1");
  if (returnTo.value) params.set("returnTo", returnTo.value);
  return withOAuthLocale(
    `/api/gsc/oauth-start?${params.toString()}`,
    locale.value,
  );
});

const formState = computed(() => ({
  error: error.value,
  loading: loading.value,
  pending: pending.value,
  returnPath: returnPath.value,
  switchAccountHref: switchAccountHref.value,
  verifiedSites: verifiedSites.value,
}));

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
      t(
        isOnboarding.value ? "gscSelect.onboardingDone" : "gscSelect.connected",
      ),
    );
    await router.push(returnPath.value);
  } catch {
    // Service messages are untranslated, so only the generic text is shown.
    $toast.error(t("gscSelect.connectFailed"), {
      description: t("gscSelect.retry"),
    });
  } finally {
    loading.value = false;
  }
};
</script>

<template>
  <AppWriteOnlyPage v-if="isOnboarding" capability="google.connect">
    <AppGscPropertySelectOnboarding>
      <AppGscPropertySelectForm
        v-model:backfill-months="backfillMonths"
        v-model:selected-site-url="selectedSiteUrl"
        v-bind="formState"
        heading-tag="h1"
        @reload="refresh()"
        @submit="connectSelectedProperty"
      />
    </AppGscPropertySelectOnboarding>
  </AppWriteOnlyPage>
  <NuxtLayout v-else name="app">
    <AppWriteOnlyPage capability="google.connect">
      <AppGscPropertySelectApp :crumbs="crumbs">
        <AppGscPropertySelectForm
          v-model:backfill-months="backfillMonths"
          v-model:selected-site-url="selectedSiteUrl"
          v-bind="formState"
          heading-tag="h2"
          @reload="refresh()"
          @submit="connectSelectedProperty"
        />
      </AppGscPropertySelectApp>
    </AppWriteOnlyPage>
  </NuxtLayout>
</template>
