<script setup lang="ts">
// The rankings dashboard was merged into the SERP overview. Ranking mails
// already sent still link here, so the route stays as a redirect.
definePageMeta({
  redirect: (to) => ({
    path: to.path.replace(/\/rankings\/?$/, ""),
    query: to.query,
  }),
});
</script>

<template>
  <div />
</template>
