<script setup lang="ts">
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "Session settings",
});

const router = useRouter();
const localePath = useLocalePath();
const { user, signOut } = useAuth();

const onSignOut = async () => {
  await signOut();
  await router.push(localePath("/"));
};
</script>

<template>
  <AppAccountSettingsShell
    title="Sessions"
    description="Review current account access."
  >
    <Card>
      <CardHeader>
        <CardTitle>Current session</CardTitle>
        <CardDescription>
          Active session management is limited to sign-out and password-change
          revocation until account-level session listing is added.
        </CardDescription>
      </CardHeader>
      <CardContent class="space-y-4">
        <div class="rounded-md border border-border bg-secondary p-4">
          <p class="text-xs font-semibold uppercase text-muted-foreground">
            Signed in as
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
