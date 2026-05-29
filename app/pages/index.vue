<script setup lang="ts">
const { isAuthenticated } = useAuth();
const localePath = useLocalePath();

onMounted(async () => {
  if (isAuthenticated.value) {
    await navigateTo(localePath("/dashboard"));
  } else {
    await navigateTo(localePath("/login"));
  }
});
</script>

<template>
  <div />
</template>
