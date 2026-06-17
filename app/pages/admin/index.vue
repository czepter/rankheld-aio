<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.dashboard.title",
  description: "admin.dashboard.description",
});

const { data: stats } = await useFetch("/api/admin/stats");
</script>

<template>
  <div class="space-y-6">
    <header class="flex flex-col gap-1">
      <h1 class="text-3xl font-semibold">
        {{ $t("admin.dashboard.heading") }}
      </h1>
      <p class="text-muted-foreground mt-1">
        {{ $t("admin.dashboard.subheading") }}
      </p>
    </header>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <Card>
        <CardHeader
          class="flex flex-row items-center justify-between space-y-0 pb-2"
        >
          <CardDescription>{{ $t("admin.stats.totalUsers") }}</CardDescription>
          <Icon name="lucide:users" class="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <p class="text-3xl font-semibold">{{ stats?.totalUsers ?? "—" }}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          class="flex flex-row items-center justify-between space-y-0 pb-2"
        >
          <CardDescription>{{
            $t("admin.stats.verifiedUsers")
          }}</CardDescription>
          <Icon
            name="lucide:badge-check"
            class="size-4 text-muted-foreground"
          />
        </CardHeader>
        <CardContent>
          <p class="text-3xl font-semibold">
            {{ stats?.verifiedUsers ?? "—" }}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          class="flex flex-row items-center justify-between space-y-0 pb-2"
        >
          <CardDescription>{{
            $t("admin.stats.signupsToday")
          }}</CardDescription>
          <Icon name="lucide:user-plus" class="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <p class="text-3xl font-semibold">{{ stats?.signupsToday ?? "—" }}</p>
        </CardContent>
      </Card>
    </div>
  </div>
</template>
