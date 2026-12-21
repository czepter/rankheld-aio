<script setup lang="ts">
import { computed, ref } from "vue";

import type { ResearchSearchSummary } from "~~/shared/types/research-history";
import { relativeTime } from "~/utils/research-ui";

const props = defineProps<{
  searches: ResearchSearchSummary[];
  /** First line and second line of an entry. */
  describe: (search: ResearchSearchSummary) => { title: string; sub: string };
}>();
const emit = defineEmits<{
  open: [search: ResearchSearchSummary];
  remove: [cuid: string];
}>();

const { t, locale } = useI18n();
const shown = ref(false);

const entries = computed(() =>
  props.searches.map((search) => ({
    search,
    ...props.describe(search),
    when: relativeTime(search.lastRunAt, locale.value, t),
  })),
);

function pick(search: ResearchSearchSummary) {
  shown.value = false;
  emit("open", search);
}
</script>

<template>
  <Popover v-if="searches.length" v-model:open="shown">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-[34px] cursor-pointer items-center gap-2 rounded-md bg-raised px-3 text-[13.5px] whitespace-nowrap text-fg hover:bg-btn-hover"
        data-recent-trigger
      >
        <span class="text-fg-3">{{ t("research.shared.recent") }}</span>
        {{ searches.length }}
        <Icon
          name="lucide:chevron-down"
          class="size-3.5 text-fg-3"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>
    <PopoverContent
      align="end"
      class="max-h-[420px] w-[min(420px,92vw)] overflow-y-auto p-1.5"
    >
      <ul>
        <li
          v-for="entry in entries"
          :key="entry.search.cuid"
          class="flex items-center gap-2 rounded-md pr-1 hover:bg-raised"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2.5 py-2 text-left"
            data-recent-entry
            @click="pick(entry.search)"
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm text-fg">{{
                entry.title
              }}</span>
              <span class="block truncate text-[12.5px] text-fg-3">{{
                entry.sub
              }}</span>
            </span>
            <span class="shrink-0 text-[12.5px] text-fg-3">{{
              entry.when
            }}</span>
          </button>
          <AppCapabilityGate capability="project.write"
            ><button
              type="button"
              class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-fg-3 hover:bg-btn-hover hover:text-fg"
              :aria-label="
                t('research.shared.removeEntry', { name: entry.title })
              "
              data-recent-remove
              @click="emit('remove', entry.search.cuid)"
            >
              <Icon
                name="lucide:x"
                class="size-3.5"
                aria-hidden="true"
              /></button
          ></AppCapabilityGate>
        </li>
      </ul>
    </PopoverContent>
  </Popover>
</template>
