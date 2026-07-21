<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Tracking Einstellungen" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Einstellungen" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Einstellungen" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Konfiguration folgt in Kürze. Keywords hinzufügen und verwalten geht
          jetzt direkt über die Keywords-Seite.
        </p>
      </div>
    </section>
  </div>
</template>
