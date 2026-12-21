<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: false,
  title: "Bing-Site auswählen",
});

type BingSite = { siteUrl: string; verified: boolean };

const route = useRoute();
const router = useRouter();
const { $toast } = useNuxtApp();
const { t } = useI18n();
const localePath = useLocalePath();

const projectId = route.params.project as string;
const connectionId = computed(() => Number(route.query.connectionId));
const reconnect = computed(() => route.query.returnTo === "settings-bing");
const returnPath = computed(() =>
  localePath(
    reconnect.value
      ? `/project/${projectId}/settings/search-console`
      : `/project/${projectId}`,
  ),
);
const crumbs = computed(() => [
  {
    label: t("nav.bottom.projectSettings"),
    to: localePath(`/project/${projectId}/settings`),
  },
  {
    label: t("settingsNav.searchPerformance"),
    to: localePath(`/project/${projectId}/settings/search-console`),
  },
  { label: t("bing.select.title") },
]);

if (!Number.isInteger(connectionId.value)) {
  throw createError({ statusCode: 400, message: "Missing Bing connection" });
}

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, pending, error } = await useAsyncData(
  `bing-sites:${connectionId.value}`,
  () =>
    $fetch<{ sites: BingSite[]; suggestedSiteUrl: string | null }>(
      `/api/bing/connections/${connectionId.value}/sites?projectCuid=${encodeURIComponent(projectId)}`,
      fetchOptions,
    ),
  { default: () => ({ sites: [], suggestedSiteUrl: null }) },
);

const verifiedSites = computed(() =>
  data.value.sites.filter((site) => site.verified),
);

const selectedSiteUrl = ref("");
const loading = ref(false);

// The site matching the project's address, else the first verified one.
watchEffect(() => {
  if (selectedSiteUrl.value) return;
  selectedSiteUrl.value =
    data.value.suggestedSiteUrl ?? verifiedSites.value[0]?.siteUrl ?? "";
});

const connectSelectedSite = async () => {
  if (!selectedSiteUrl.value) return;

  loading.value = true;
  try {
    await $fetch(`/api/projects/${projectId}/bing/connect`, {
      method: "POST",
      body: {
        bingConnectionId: connectionId.value,
        siteUrl: selectedSiteUrl.value,
        reconnect: reconnect.value,
      },
    });
    $toast.success(t("bing.select.connected"));
    await router.push(returnPath.value);
  } catch (connectError) {
    $toast.error(t("bing.select.connectFailed"), {
      description:
        connectError instanceof Error
          ? connectError.message
          : t("bing.select.retry"),
    });
  } finally {
    loading.value = false;
  }
};
</script>

<template>
  <NuxtLayout name="app">
    <AppWriteOnlyPage capability="google.connect">
      <div class="prototype-screen min-w-0 overflow-hidden">
        <AppPrototypePageHeader
          :title="$t('bing.select.title')"
          :crumbs="crumbs"
        />

        <section class="prototype-content w-full max-w-3xl space-y-4">
          <RhCard :title="$t('bing.select.site')">
            <template #actions>
              <NuxtLink
                :to="returnPath"
                class="text-sm text-fg-2 no-underline hover:text-fg"
              >
                {{ $t("bing.select.cancel") }}
              </NuxtLink>
            </template>

            <p v-if="pending" class="py-8 text-sm text-fg-2">
              {{ $t("bing.select.loading") }}
            </p>
            <p v-else-if="error" class="py-8 text-sm text-destructive">
              {{ $t("bing.select.failed") }}
            </p>
            <p v-else-if="!verifiedSites.length" class="py-8 text-sm text-fg-2">
              {{ $t("bing.select.none") }}
            </p>

            <form
              v-else
              class="mt-4 space-y-5"
              @submit.prevent="connectSelectedSite"
            >
              <div class="space-y-2">
                <label
                  v-for="site in verifiedSites"
                  :key="site.siteUrl"
                  class="flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded-md border px-3 py-3 transition-colors hover:bg-hover"
                  :class="
                    selectedSiteUrl === site.siteUrl
                      ? 'border-fg bg-raised'
                      : 'border-line'
                  "
                >
                  <span
                    class="block min-w-0 flex-1 truncate font-mono text-sm text-fg"
                  >
                    {{ site.siteUrl }}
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

              <div class="flex justify-end">
                <Button type="submit" :loading="loading">
                  {{ $t("bing.select.submit") }}
                </Button>
              </div>
            </form>
          </RhCard>
        </section>
      </div>
    </AppWriteOnlyPage>
  </NuxtLayout>
</template>
