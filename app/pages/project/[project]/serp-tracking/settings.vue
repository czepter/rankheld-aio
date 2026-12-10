<script setup lang="ts">
/* The SERP defaults moved to the project settings. */
definePageMeta({
  middleware: "auth",
  layout: "app",
  redirect: (to) => ({
    path: to.path.replace(
      /\/serp-tracking\/settings\/?$/,
      "/settings/serp-tracking",
    ),
    query: to.query,
  }),
});
</script>

<template>
  <div />
</template>
