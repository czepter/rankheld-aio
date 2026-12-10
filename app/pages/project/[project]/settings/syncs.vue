<script setup lang="ts">
/* The old address of the Search Console settings; links and emails still use it. */
definePageMeta({
  middleware: "auth",
  layout: "app",
  redirect: (to) => ({
    path: to.path.replace(/\/syncs\/?$/, "/search-console"),
    query: to.query,
  }),
});
</script>

<template>
  <div />
</template>
