<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  redirect: (to) => ({
    path: `${to.path.replace(/\/+$/, "")}/search-console`,
    query: to.query,
  }),
});
</script>

<template>
  <div />
</template>
