<script setup lang="ts">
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
const router = useRouter();
const localePath = useLocalePath();
const { t } = useI18n();
const { user, signOut } = useAuth();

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
  await router.push(localePath("/"));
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
        </nav>

        <main class="min-w-0">
          <slot />
        </main>
      </div>
    </section>
  </div>
</template>
