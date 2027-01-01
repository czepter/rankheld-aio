<script setup lang="ts">
import { useTeams } from "~/composables/useTeams";

type SettingsNavItem = {
  label: string;
  to: string;
  exact?: boolean;
};

defineProps<{
  title: string;
  description?: string;
}>();

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const { user, signOut } = useAuth();

/* The way to a first team. Later the sidebar leads to the team page. */
const { enabled, teams, status } = useTeams();
const offerTeam = computed(
  () => status.value === "success" && enabled.value && !teams.value.length,
);
const createOpen = ref(false);
const createButton = ref<HTMLElement | null>(null);
watch(createOpen, (open) => {
  if (!open) setTimeout(() => createButton.value?.focus(), 0);
});

const navItems = computed<SettingsNavItem[]>(() => [
  {
    label: t("account.nav.profile"),
    to: localePath("/account/profile"),
    exact: true,
  },
  {
    label: t("account.nav.email"),
    to: localePath("/account/email"),
    exact: true,
  },
  {
    label: t("account.nav.security"),
    to: localePath("/account/security"),
    exact: true,
  },
  {
    label: t("account.nav.mcp"),
    to: localePath("/account/mcp"),
    exact: true,
  },
  {
    label: t("account.nav.costs"),
    to: localePath("/account/costs"),
    exact: true,
  },
  {
    label: t("account.nav.tracking"),
    to: localePath("/account/tracking"),
    exact: true,
  },
  {
    label: t("account.nav.sessions"),
    to: localePath("/account/sessions"),
    exact: true,
  },
]);

const isActive = (item: SettingsNavItem) =>
  item.exact ? route.path === item.to : route.path.startsWith(item.to);

const onSignOut = async () => {
  await signOut();
  await navigateTo(localePath("/login"), { replace: true, external: true });
};
</script>

<template>
  <div class="prototype-screen">
    <section class="prototype-content">
      <header
        class="mb-6 flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h1 class="text-xl font-semibold tracking-tight text-foreground">
            {{ title }}
          </h1>
          <p v-if="description" class="mt-1 text-sm text-muted-foreground">
            {{ description }}
          </p>
          <p class="mt-1 text-sm text-muted-foreground">
            {{ user?.email }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <slot name="actions" />
          <Button variant="outline" size="sm" @click="onSignOut">
            <Icon name="lucide:log-out" class="size-4" aria-hidden="true" />
            {{ $t("account.signOut") }}
          </Button>
        </div>
      </header>

      <div class="grid gap-6 lg:grid-cols-[180px_minmax(0,760px)]">
        <nav
          :aria-label="t('account.nav.label')"
          class="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-1 lg:overflow-visible lg:pb-0"
        >
          <NuxtLink
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            :class="[
              'flex h-9 shrink-0 items-center border-l-2 px-3 text-sm font-medium transition-colors lg:w-full',
              isActive(item)
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            ]"
          >
            {{ item.label }}
          </NuxtLink>
          <button
            v-if="offerTeam"
            ref="createButton"
            type="button"
            class="flex h-9 shrink-0 cursor-pointer items-center border-l-2 border-transparent px-3 text-left text-sm font-medium text-muted-foreground transition-colors hover:text-foreground max-md:h-11 lg:w-full"
            @click="createOpen = true"
          >
            {{ t("teams.create.title") }}
          </button>
        </nav>

        <main class="min-w-0">
          <slot />
        </main>
      </div>
    </section>
    <AppTeamCreateDialog v-model:open="createOpen" />
  </div>
</template>
