<script setup lang="ts">
/* The traffic lights moved to the first tab of the Site-Audit. Bookmarks
   still point here, so the route stays as a redirect. */
definePageMeta({
  middleware: "auth",
  layout: "app",
  redirect: (to) => ({
    path: to.path.replace(/\/website-check\/?$/, "/audit"),
    query: to.query,
  }),
});
</script>

<template>
  <div />
</template>
