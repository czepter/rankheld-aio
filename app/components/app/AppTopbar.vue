<script setup lang="ts">
import { toIsoDay } from "~/utils/iso-day";
import { dataFreshnessPill } from "~/utils/data-freshness-pill";

const localePath = useLocalePath();
const route = useRoute();
const { locale } = useI18n();
const { user } = useAuth();

const initials = computed(() => {
  const name = user.value?.name ?? user.value?.email ?? "?";
  return name.slice(0, 2).toUpperCase();
});

const { data: freshness } = useProjectDataFreshness(
  () => route.params.project as string | undefined,
);

/* What the page itself has to report takes the place of the data's age. */
const status = useTopbarStatus();

/* Hidden outside a project and while there is no Search Console data. */
const pill = computed(() =>
  route.params.project
    ? dataFreshnessPill(
        freshness.value?.gscDataThrough ?? null,
        toIsoDay(new Date()),
        locale.value,
      )
    : null,
);
</script>

<template>
  <header
    class="sticky top-0 z-50 flex h-[58px] items-center gap-1 bg-shell px-2 sm:gap-2 sm:px-3 md:gap-4 md:pr-[18px] md:pl-5"
  >
    <AppNavDrawer />

    <NuxtLink
      :to="localePath('/dashboard')"
      class="flex items-center gap-2.5 font-serif text-[21px] leading-none tracking-tight text-fg no-underline"
    >
      <svg viewBox="0 0 24 24" class="size-[22px]" aria-hidden="true">
        <rect
          x="3"
          y="13"
          width="4.5"
          height="8"
          rx="1.3"
          fill="var(--orange)"
          opacity=".55"
        />
        <rect
          x="9.75"
          y="8"
          width="4.5"
          height="13"
          rx="1.3"
          fill="var(--orange)"
          opacity=".8"
        />
        <rect
          x="16.5"
          y="3"
          width="4.5"
          height="18"
          rx="1.3"
          fill="var(--orange)"
        />
      </svg>
      <!-- On a phone only the mark is drawn; the text still names the link. -->
      <span class="max-sm:sr-only">Rankheld</span>
    </NuxtLink>

    <AppGlobalSearch />

    <AppThemeSwitch />

    <AppNotifications />

    <NuxtLink
      :to="localePath('/account')"
      class="flex size-8 shrink-0 items-center justify-center rounded-full bg-raised text-[11px] font-semibold text-fg-2 transition-colors hover:bg-btn-hover hover:text-fg"
      :aria-label="$t('auth.userMenu.account')"
    >
      {{ initials }}
    </NuxtLink>

    <AppReadOnlyChip />

    <span
      v-if="status"
      class="inline-flex h-8 min-w-0 items-center gap-2 rounded-md bg-raised px-2 text-[13.5px] whitespace-nowrap text-fg sm:px-3"
      role="status"
    >
      <span
        class="size-[7px] shrink-0 rounded-full"
        :class="status.tone === 'green' ? 'bg-green' : 'bg-amber'"
        aria-hidden="true"
      />
      <span class="truncate">{{ status.text }}</span>
    </span>
    <span
      v-else-if="pill"
      class="inline-flex h-8 min-w-0 items-center gap-2 rounded-md bg-raised px-2 text-[13.5px] whitespace-nowrap text-fg sm:px-3"
      :title="$t('shell.dataThrough', { date: pill.date })"
    >
      <span
        class="size-[7px] shrink-0 rounded-full"
        :class="pill.fresh ? 'bg-green' : 'bg-amber'"
        aria-hidden="true"
      />
      <span class="truncate">
        {{ $t("shell.dataThrough", { date: pill.date }) }}
      </span>
    </span>
  </header>
</template>
