<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Competitors" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Competitors" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Competitors" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Competitors. Wettbewerber-Tracking folgt in Kürze.
        </p>
      </div>
    </section>
  </div>
</template>
