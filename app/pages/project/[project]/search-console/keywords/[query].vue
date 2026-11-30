<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });

const route = useRoute();
const keywordQueryId = route.params.query as string;
</script>

<template>
  <AppKeywordDetailView
    :key="keywordQueryId"
    source="gsc"
    :route-id="keywordQueryId"
  />
</template>
