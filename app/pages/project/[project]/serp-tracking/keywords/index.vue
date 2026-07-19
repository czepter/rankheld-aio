<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Keywords" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keywords" },
]);

const settingsPath = computed(() =>
  localePath(`/project/${projectId}/serp-tracking/settings`),
);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Keywords" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Keywords. Füge Keywords in den
          <NuxtLink :to="settingsPath" class="text-primary hover:underline">
            SERP-Tracking-Einstellungen
          </NuxtLink>
          hinzu.
        </p>
      </div>
    </section>
  </div>
</template>
