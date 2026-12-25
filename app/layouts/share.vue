<!-- A shared page: the mark, whose data it is and from when. No session and no
     link into the app; the tabs only switch between the shared areas. -->
<script setup lang="ts">
defineProps<{
  domain?: string;
  period?: string;
  /** The shared areas of a project link; with fewer than two there is no bar. */
  tabs?: { key: string; label: string; current: boolean }[];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="min-h-dvh bg-surface">
    <header
      class="flex min-h-[60px] flex-wrap items-center gap-x-3.5 gap-y-1 bg-shell px-4 py-3 sm:px-8"
    >
      <AppBrandMark />
      <p
        v-if="domain"
        class="flex w-full flex-wrap gap-x-4 text-[13px] text-fg-2 sm:ml-auto sm:w-auto sm:text-sm"
      >
        <span class="font-medium wrap-anywhere text-fg">{{ domain }}</span>
        <span>{{ period }}</span>
      </p>
    </header>
    <nav
      v-if="tabs && tabs.length > 1"
      class="overflow-x-auto border-b border-line bg-shell px-4 sm:px-8"
      :aria-label="t('sharePage.areas')"
    >
      <ul class="flex w-max gap-5 sm:gap-6">
        <li v-for="tab in tabs" :key="tab.key">
          <!-- `custom`: the router's own aria-current ignores the query. -->
          <NuxtLink
            v-slot="{ href, navigate }"
            :to="{ query: { area: tab.key } }"
            custom
          >
            <a
              :href="href ?? undefined"
              :aria-current="tab.current ? 'page' : undefined"
              class="block border-b-2 py-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              :class="
                tab.current
                  ? 'border-blue font-medium text-fg'
                  : 'border-transparent text-fg-2 hover:text-fg'
              "
              @click="navigate"
            >
              {{ tab.label }}
            </a>
          </NuxtLink>
        </li>
      </ul>
    </nav>
    <main
      class="mx-auto max-w-[1080px] px-4 pt-6 pb-10 sm:px-6 sm:pt-8 sm:pb-14"
    >
      <slot />
    </main>
  </div>
</template>
