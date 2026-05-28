<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.settings.title",
  description: "admin.settings.description",
});
</script>

<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-3xl font-semibold">{{ $t("admin.settings.heading") }}</h1>
      <p class="text-muted-foreground mt-1">
        {{ $t("admin.settings.subheading") }}
      </p>
    </header>
    <Card>
      <CardHeader>
        <CardTitle>{{ $t("admin.settings.placeholder.heading") }}</CardTitle>
        <CardDescription>
          {{ $t("admin.settings.placeholder.body") }}
        </CardDescription>
      </CardHeader>
    </Card>
  </div>
</template>
