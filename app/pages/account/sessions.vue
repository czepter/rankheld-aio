<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "account.sessions.pageTitle",
});

const localePath = useLocalePath();
const { user, signOut } = useAuth();

const onSignOut = async () => {
  await signOut();
  await navigateTo(localePath("/login"), { replace: true, external: true });
};
</script>

<template>
  <AppAccountSettingsShell :title="$t('account.nav.sessions')">
    <Card>
      <CardHeader>
        <CardTitle>{{ $t("account.sessions.current") }}</CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <div class="rounded-md border border-border bg-secondary p-4">
          <p class="text-xs font-semibold text-muted-foreground">
            {{ $t("account.sessions.signedInAs") }}
          </p>
          <p class="mt-1 text-sm font-medium text-foreground">
            {{ user?.email }}
          </p>
        </div>
      </CardContent>
      <CardFooter class="justify-end">
        <Button variant="outline" @click="onSignOut">
          <Icon name="lucide:log-out" class="size-4" aria-hidden="true" />
          {{ $t("account.signOut") }}
        </Button>
      </CardFooter>
    </Card>
  </AppAccountSettingsShell>
</template>
