<script setup lang="ts">
/* Paid searches stay openable, also after the cache time. */
import { dayLabel } from "~/utils/backlinks-view";
import type { BacklinkSearchView } from "~~/shared/types/backlink-tables";
import type { ResearchScope } from "~~/shared/utils/research-target";

export type RecentSearch = {
  cuid: string;
  params: {
    target: { host: string; path: string; scope: ResearchScope };
    includeSpam: boolean;
    view?: BacklinkSearchView;
  };
  lastRunAt: string;
};

defineProps<{ searches: RecentSearch[] }>();

const emit = defineEmits<{ open: [search: RecentSearch] }>();

const { t, locale } = useI18n();

/** "heute, 08:14" or "08.12." */
function when(at: string) {
  const date = new Date(at);
  if (date.toDateString() === new Date().toDateString()) {
    const time = new Intl.DateTimeFormat(locale.value, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
    return t("research.backlinks.recent.today", { time });
  }
  return dayLabel(at, locale.value);
}

const label = (search: RecentSearch) =>
  `${search.params.target.host}${search.params.target.path}`;
</script>

<template>
  <section v-if="searches.length">
    <h2 class="text-[17px] font-medium text-fg">
      {{ t("research.backlinks.recent.title") }}
    </h2>
    <ul class="mt-2">
      <li
        v-for="search in searches"
        :key="search.cuid"
        class="border-b border-line-soft last:border-b-0"
      >
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-3 py-3 text-left"
          @click="emit('open', search)"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm text-fg">{{
              label(search)
            }}</span>
            <span class="block text-[13px] text-fg-2">{{
              t(`research.target.scope.${search.params.target.scope}`)
            }}</span>
          </span>
          <span class="shrink-0 text-[13px] text-fg-3">{{
            when(search.lastRunAt)
          }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>
