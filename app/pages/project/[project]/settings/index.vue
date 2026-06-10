<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Einstellungen" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Project Settings" },
]);

const settingsCards = computed(() => [
  {
    title: "Syncs",
    description: "GSC-Syncs starten, Status verfolgen und API-Quota prüfen.",
    icon: "lucide:refresh-cw",
    to: localePath(`/project/${projectId}/settings/syncs`),
  },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Project Settings" :crumbs="crumbs" />

    <section class="prototype-content">
      <div class="grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-2">
        <NuxtLink
          v-for="card in settingsCards"
          :key="card.to"
          :to="card.to"
          class="prototype-card block p-4 transition-colors hover:border-primary/60"
        >
          <div class="flex items-start gap-3">
            <span
              class="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-primary"
            >
              <Icon :name="card.icon" class="size-4" aria-hidden="true" />
            </span>
            <span>
              <span class="block text-sm font-semibold text-foreground">
                {{ card.title }}
              </span>
              <span class="mt-1 block text-sm text-muted-foreground">
                {{ card.description }}
              </span>
            </span>
          </div>
        </NuxtLink>
      </div>
    </section>
  </div>
</template>
