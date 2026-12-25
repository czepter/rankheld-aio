<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "pageComparison.title",
});

const route = useRoute();
const projectId = route.params.project as string;
const trackedId = route.params.keyword as string;
</script>

<template>
  <AppPageComparisonView
    :key="trackedId"
    :project-id="projectId"
    :tracked-id="trackedId"
  />
</template>
