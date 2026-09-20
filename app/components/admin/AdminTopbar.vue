<script setup lang="ts">
const { locale, locales } = useI18n();
const localePath = useLocalePath();
const { user, signOut } = useAuth();
const router = useRouter();
const route = useRoute();

/* Pages already declare their title in definePageMeta; reuse it rather than
   listing the admin routes a second time. */
const pageTitle = computed(() =>
  typeof route.meta.title === "string" ? route.meta.title : null,
);

const availableLocales = computed(() =>
  locales.value.filter(({ code }) => code !== locale.value),
);

const initials = computed(() => {
  const name = user.value?.name ?? user.value?.email ?? "";
  return (
    name
      .split(" ")
      .map((part) => part[0])
      .filter(Boolean)
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
});

const onSignOut = async () => {
  await signOut();
  await router.push(localePath("/"));
};
</script>

<template>
  <header
    class="sticky top-0 z-50 flex h-14 items-center gap-3 border-b border-border bg-background px-4"
  >
    <Sheet>
      <SheetTrigger as-child>
        <Button
          variant="outline"
          size="icon"
          class="md:hidden"
          :aria-label="$t('admin.shell.mobileMenu')"
        >
          <Icon name="lucide:menu" class="size-4" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" class="w-72 p-0">
        <SheetHeader class="border-b px-4 py-4 text-left">
          <SheetTitle>{{ $t("admin.shell.controlPlane") }}</SheetTitle>
        </SheetHeader>
        <AdminSidebar :mobile="true" class="border-0" />
      </SheetContent>
    </Sheet>

    <nav
      class="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground"
      aria-label="Breadcrumb"
    >
      <span class="truncate">{{ $t("admin.shell.controlPlane") }}</span>
      <template v-if="pageTitle">
        <Icon
          name="lucide:chevron-right"
          class="size-3.5 shrink-0 opacity-50"
          aria-hidden="true"
        />
        <span class="truncate font-medium text-foreground">
          {{ $t(pageTitle) }}
        </span>
      </template>
    </nav>

    <span class="flex-1" />

    <Button as-child variant="outline" class="hidden sm:inline-flex">
      <NuxtLink :to="localePath('/dashboard')">
        <Icon name="lucide:arrow-left" class="size-4" />
        {{ $t("admin.shell.backToApp") }}
      </NuxtLink>
    </Button>

    <span class="mx-1 hidden h-4 w-px shrink-0 bg-border sm:block" />

    <ClientOnly>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button aria-label="Color Mode Menu" variant="outline" size="icon">
            <Icon
              :name="
                $colorMode.preference === 'system'
                  ? 'lucide:monitor'
                  : $colorMode.preference === 'dark'
                    ? 'lucide:moon'
                    : 'lucide:sun'
              "
              class="size-4"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem @click="$colorMode.preference = 'light'">
            {{ $t("colorMode.light") }}
          </DropdownMenuItem>
          <DropdownMenuItem @click="$colorMode.preference = 'dark'">
            {{ $t("colorMode.dark") }}
          </DropdownMenuItem>
          <DropdownMenuItem @click="$colorMode.preference = 'system'">
            {{ $t("colorMode.system") }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ClientOnly>

    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button size="icon" variant="outline" aria-label="Language Menu">
          <Icon name="lucide:globe" class="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          v-for="{ code, name } in availableLocales"
          :key="code"
          as-child
        >
          <NuxtLink :to="$switchLocalePath(code)">
            {{ name }}
          </NuxtLink>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    <ClientOnly>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button
            variant="outline"
            size="icon"
            aria-label="User Menu"
            class="text-xs font-semibold"
          >
            {{ initials }}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="min-w-48">
          <DropdownMenuLabel class="font-normal">
            <div class="truncate text-sm font-medium">{{ user?.name }}</div>
            <div class="truncate text-xs text-muted-foreground">
              {{ user?.email }}
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem as-child>
            <NuxtLink :to="localePath('/account')">
              <Icon name="lucide:user" class="size-4" />
              {{ $t("auth.userMenu.account") }}
            </NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuItem as-child>
            <NuxtLink :to="localePath('/dashboard')">
              <Icon name="lucide:arrow-left" class="size-4" />
              {{ $t("admin.shell.backToApp") }}
            </NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem @click="onSignOut">
            <Icon name="lucide:log-out" class="size-4" />
            {{ $t("auth.userMenu.signOut") }}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ClientOnly>
  </header>
</template>
