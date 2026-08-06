<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Einstellungen" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, refresh } = await useAsyncData(
  `serp-defaults:${projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/serp-defaults`,
      fetchOptions,
    ),
  {
    default: () => ({
      defaultSerpLocationCode: null,
      defaultSerpLanguageCode: null,
    }),
  },
);

const locationCode = ref(data.value.defaultSerpLocationCode);
const languageCode = ref(data.value.defaultSerpLanguageCode);
watch(data, (d) => {
  locationCode.value = d.defaultSerpLocationCode;
  languageCode.value = d.defaultSerpLanguageCode;
});

const saving = ref(false);
const saveState = ref<"idle" | "success" | "error">("idle");

async function save() {
  saving.value = true;
  saveState.value = "idle";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(projectId)}/serp-defaults`,
      {
        method: "PATCH",
        body: {
          locationCode: locationCode.value,
          languageCode: languageCode.value,
        },
      },
    );
    saveState.value = "success";
    await refresh();
  } catch {
    saveState.value = "error";
  } finally {
    saving.value = false;
  }
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.settings.title") },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="$t('serp.settings.title')"
      :crumbs="crumbs"
    />
    <section class="prototype-content">
      <div class="prototype-card max-w-md space-y-3 p-4">
        <div>
          <h2 class="text-sm font-semibold">
            {{ $t("serp.settings.defaultsCardTitle") }}
          </h2>
          <p class="mt-1 text-xs text-muted-foreground">
            {{ $t("serp.settings.defaultsCardDescription") }}
          </p>
        </div>

        <AppSerpLocationPicker
          v-model:location-code="locationCode"
          v-model:language-code="languageCode"
        />

        <p v-if="saveState === 'success'" class="text-xs text-success">
          {{ $t("serp.settings.saveSuccess") }}
        </p>
        <p v-if="saveState === 'error'" class="text-xs text-destructive">
          {{ $t("serp.settings.saveError") }}
        </p>

        <Button :disabled="saving" @click="save">
          {{ saving ? $t("serp.settings.saving") : $t("serp.settings.save") }}
        </Button>
      </div>
    </section>
  </div>
</template>
