<script setup lang="ts">
import PropertyCard from "~/components/app/PropertyCard.vue";

definePageMeta({
  middleware: "auth",
  layout: "app",
});

const { projects } = await useProjectData();
</script>

<template>
  <div class="p-6">
    <!-- Page header -->
    <div
      class="flex items-center justify-between mb-6 pb-5 border-b border-border"
    >
      <div>
        <h1 class="text-lg font-bold tracking-tight">Projects</h1>
        <p class="text-sm text-muted-foreground mt-0.5">
          {{ projects.length }} properties
        </p>
      </div>
      <Button
        class="bg-primary text-primary-foreground hover:bg-primary/90 text-xs"
        size="sm"
      >
        <Icon name="lucide:plus" class="size-3.5 mr-1" />
        Add property
      </Button>
    </div>

    <!-- Properties grid -->
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
      <PropertyCard
        v-for="project in projects"
        :key="project.id"
        :project="project"
      />
    </div>
  </div>
</template>
