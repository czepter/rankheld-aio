<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.settings.title",
  description: "admin.settings.description",
});

const { t } = useI18n();
const { $toast } = useNuxtApp();
const runningPageChecks = ref(false);

async function runPageStatusChecks() {
  runningPageChecks.value = true;

  try {
    const result = await $fetch<{ queuedPages: number }>(
      "/api/admin/page-status-checks",
      { method: "POST" },
    );

    $toast.success(
      t("admin.settings.commands.pageStatusChecks.success", {
        count: result.queuedPages,
      }),
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : t("auth.errors.generic");
    $toast.error(t("admin.settings.commands.pageStatusChecks.failed"), {
      description: message,
    });
  } finally {
    runningPageChecks.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <header class="flex flex-col gap-1">
      <h1 class="text-3xl font-semibold">{{ $t("admin.settings.heading") }}</h1>
      <p class="text-muted-foreground mt-1">
        {{ $t("admin.settings.subheading") }}
      </p>
    </header>
    <Card>
      <CardHeader>
        <CardTitle>
          {{ $t("admin.settings.commands.pageStatusChecks.heading") }}
        </CardTitle>
        <CardDescription>
          {{ $t("admin.settings.commands.pageStatusChecks.body") }}
        </CardDescription>
      </CardHeader>
      <CardFooter>
        <Button :loading="runningPageChecks" @click="runPageStatusChecks">
          {{ $t("admin.settings.commands.pageStatusChecks.run") }}
        </Button>
      </CardFooter>
    </Card>
  </div>
</template>
