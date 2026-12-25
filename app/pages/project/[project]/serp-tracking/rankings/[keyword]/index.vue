<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "pageTitles.keywordDetail",
});

const route = useRoute();
const keywordId = route.params.keyword as string;
</script>

<template>
  <AppKeywordDetailView
    :key="keywordId"
    source="tracked"
    :route-id="keywordId"
  />
</template>
