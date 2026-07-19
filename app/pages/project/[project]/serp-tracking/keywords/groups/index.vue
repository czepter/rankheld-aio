<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Gruppen" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keyword-Gruppen" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Keyword-Gruppen" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Gruppen. Keyword-Gruppen für getrackte Keywords folgen in
          Kürze.
        </p>
      </div>
    </section>
  </div>
</template>
