<script setup lang="ts">
import { navigationMenuTriggerStyle } from "../ui/navigation-menu";

const [DefineNavigationMenu, ReuseNavigationMenu] = createReusableTemplate();
const { general } = storeToRefs(useLinkGroupsStore());
const { locale, locales } = useI18n();
const localePath = useLocalePath();
const { user, isAuthenticated, isAdmin, signOut } = useAuth();

const availableLocales = computed(() =>
  locales.value.filter(({ code }) => code !== locale.value),
);

const initials = computed(() => {
  const name = user.value?.name ?? "";
  return name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
});

const onSignOut = async () => {
  await signOut();
  await navigateTo(localePath("/login"), { replace: true, external: true });
};
</script>

<template>
  <DefineNavigationMenu v-slot="{ sheetClose }">
    <NavigationMenu class="items-start">
      <NavigationMenuList>
        <NavigationMenuItem v-for="{ name, to } in general.links" :key="to">
          <SheetClose v-if="sheetClose">
            <NuxtLink :class="navigationMenuTriggerStyle()" :to>
              {{ name }}
            </NuxtLink>
          </SheetClose>
          <NuxtLink v-else :class="navigationMenuTriggerStyle()" :to>
            {{ name }}
          </NuxtLink>
        </NavigationMenuItem>
      </NavigationMenuList>
    </NavigationMenu>
  </DefineNavigationMenu>
  <header class="fixed top-0 left-0 w-full py-3 bg-background border-b z-50">
    <nav
      class="container flex justify-between [&>div]:flex [&>div]:items-center [&>div]:gap-3"
    >
      <div>
        <LayoutLogo />
        <ReuseNavigationMenu class="hidden md:flex" />
      </div>
      <div>
        <ClientOnly>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button
                aria-label="Color Mode Menu"
                variant="outline"
                size="icon"
              >
                <Icon
                  :name="
                    $colorMode.preference === 'system'
                      ? 'lucide:monitor'
                      : $colorMode.preference === 'dark'
                        ? 'lucide:moon'
                        : 'lucide:sun'
                  "
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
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
              <Icon name="lucide:globe" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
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
          <template v-if="isAuthenticated">
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="User Menu"
                  class="font-semibold text-xs"
                >
                  {{ initials || "?" }}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent class="min-w-44">
                <DropdownMenuLabel class="font-normal">
                  <div class="text-sm font-medium">{{ user?.name }}</div>
                  <div class="text-xs text-muted-foreground truncate">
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
                <DropdownMenuItem v-if="isAdmin" as-child>
                  <NuxtLink :to="localePath('/admin')">
                    <Icon name="lucide:shield" class="size-4" />
                    {{ $t("auth.userMenu.admin") }}
                  </NuxtLink>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem @click="onSignOut">
                  <Icon name="lucide:log-out" class="size-4" />
                  {{ $t("auth.userMenu.signOut") }}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </template>
          <template v-else>
            <Button as-child variant="outline" size="sm">
              <NuxtLink :to="localePath('/login')">
                {{ $t("auth.userMenu.signIn") }}
              </NuxtLink>
            </Button>
          </template>
        </ClientOnly>

        <Sheet>
          <SheetTrigger class="flex md:hidden" as-child>
            <Button variant="outline" size="icon" aria-label="Header Menu">
              <Icon name="lucide:menu" />
            </Button>
          </SheetTrigger>
          <SheetContent class="p-4">
            <ReuseNavigationMenu
              class="[&_ul]:flex-col [&_ul]:items-start"
              :sheet-close="true"
            />
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  </header>
</template>
