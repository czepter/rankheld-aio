<script setup lang="ts">
import type { OwnProfilesResponse } from "~~/shared/types/own-profiles";
import { normalizeOwnProfileUrl } from "~~/shared/utils/own-profiles";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "SERP-Tracking",
});

const route = useRoute();
const { $toast } = useNuxtApp();
const { t } = useI18n();
const projectId = route.params.project as string;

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
    $toast.success(t("serp.settings.saveSuccess"));
  } catch {
    $toast.error(t("serp.settings.saveError"));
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
</script>

<template>
  <div class="space-y-8" data-settings-serp-tracking>
    <div>
      <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
        {{ t("serp.settings.title") }}
      </h2>
      <p class="mt-1.5 text-[15px] text-fg-2">
        {{ t("serp.settings.description") }}
      </p>
    </div>

    <RhCard
      :title="t('serp.settings.locationCardTitle')"
      :subtitle="t('serp.settings.locationCardDescription')"
    >
      <div class="mt-4">
        <AppSerpLocationPicker
          v-model:location-code="defaultLocationCode"
          v-model:language-code="defaultLanguageCode"
          layout="row"
        />
      </div>
      <div class="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button :disabled="serpDefaultsSaving" @click="saveSerpDefaults">
          {{
            serpDefaultsSaving
              ? t("serp.settings.saving")
              : t("serp.settings.save")
          }}
        </Button>
        <span class="text-sm text-fg-2">{{ t("serp.settings.saveHint") }}</span>
      </div>
    </RhCard>

    <section data-own-profiles>
      <h3 class="text-[17px] font-medium text-fg">
        {{ t("ownProfiles.title") }}
      </h3>
      <p class="mt-1 mb-3 text-[15px] text-fg-2">
        {{ t("ownProfiles.description") }}
      </p>

      <div
        class="divide-y divide-line-soft overflow-hidden rounded-xl bg-card shadow-card"
      >
        <p
          v-if="profileUrls.length === 0"
          class="px-[22px] py-3.5 text-sm text-fg-2"
        >
          {{ t("ownProfiles.empty") }}
        </p>
        <div
          v-for="url in profileUrls"
          :key="url"
          class="flex items-center justify-between gap-3 px-[22px] py-3"
        >
          <div class="min-w-0">
            <span class="block truncate font-mono text-sm text-fg">{{
              url
            }}</span>
            <span
              v-if="profileStatByUrl.get(url)"
              class="mt-0.5 block text-[13.5px] text-fg-2"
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
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            :disabled="profileSaving"
            :aria-label="t('ownProfiles.removeLabel', { url })"
            :title="t('ownProfiles.remove')"
            @click="removeProfile(url)"
          >
            <Icon name="lucide:x" class="size-4" aria-hidden="true" />
          </Button>
        </div>

        <AppSerpStatusLine
          v-for="suggestion in profileSuggestions"
          :key="suggestion.url"
          tone="info"
          class="!mb-0 !items-center !rounded-none !px-[22px] !py-3"
          data-profile-suggestion
        >
          <Icon
            name="lucide:info"
            class="mr-2 inline size-4 align-text-bottom"
            aria-hidden="true"
          />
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
          class="flex items-center gap-2 px-[22px] py-3"
          @submit.prevent="addProfile"
        >
          <Input
            v-model="profileInput"
            class="min-w-0 flex-1"
            :aria-label="t('ownProfiles.inputLabel')"
            :placeholder="t('ownProfiles.placeholder')"
            :disabled="profileSaving"
            autocomplete="off"
          />
          <Button
            type="submit"
            variant="ghost"
            :disabled="profileSaving || profileInput.trim() === ''"
          >
            {{ profileSaving ? t("ownProfiles.adding") : t("ownProfiles.add") }}
          </Button>
        </form>
      </div>

      <p v-if="profileError" role="alert" class="mt-2 text-sm text-destructive">
        {{ profileError }}
      </p>
      <p v-else-if="profileSaved" class="mt-2 text-sm text-fg-2">
        {{ profileSaved }}
      </p>
    </section>
  </div>
</template>
