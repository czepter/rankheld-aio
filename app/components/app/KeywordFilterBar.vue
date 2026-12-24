<script setup lang="ts">
import { computed, onMounted, ref } from "vue";

import { relativeDayLabel } from "~/utils/relative-day";

type StatusFilter = "active" | "paused" | "all";
type FrequencyFilter = "all" | "low" | "medium" | "high";

const props = defineProps<{
  search: string;
  status: StatusFilter;
  group: string;
  frequency: FrequencyFilter;
  groups: { id: string; name: string }[];
  visibleCount: number;
  totalCount: number;
  lastMeasuredAt: string | null;
  /** While the list is not loaded there is nothing to count. */
  countsUnavailable?: boolean;
}>();

const emit = defineEmits<{
  "update:search": [value: string];
  "update:status": [value: StatusFilter];
  "update:group": [value: string];
  "update:frequency": [value: FrequencyFilter];
  reset: [];
}>();

const { t, locale } = useI18n();

const statusOptions = computed(() => [
  {
    value: "active" as const,
    label: t("serp.keywordsPage.statusFilterActive"),
  },
  {
    value: "paused" as const,
    label: t("serp.keywordsPage.statusFilterPaused"),
  },
  { value: "all" as const, label: t("serp.keywordsPage.statusFilterAll") },
]);

const groupOptions = computed(() => [
  { value: "all", label: t("serp.keywordsPage.groupFilterAll") },
  { value: "ungrouped", label: t("serp.keywordsPage.groupFilterUngrouped") },
  ...props.groups.map((group) => ({ value: group.id, label: group.name })),
]);

const frequencyOptions = computed(() => [
  { value: "all", label: t("serp.keywordsPage.filterBar.frequencyAll") },
  { value: "low", label: t("serp.keywordsPage.frequencyLabels.low") },
  { value: "medium", label: t("serp.keywordsPage.frequencyLabels.medium") },
  { value: "high", label: t("serp.keywordsPage.frequencyLabels.high") },
]);

const labelFor = (options: { value: string; label: string }[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

// Status is deliberately excluded: it has its own always-visible control, so
// counting it here would badge the popover for a filter the popover does not
// contain.
const activeFilterCount = computed(
  () => (props.group === "all" ? 0 : 1) + (props.frequency === "all" ? 0 : 1),
);

/*
 * "Today" depends on the reader's time zone, which the server (UTC) does not
 * know. The label therefore appears once the page runs in the browser: the
 * markup of both sides stays equal while it hydrates.
 */
const readerClock = ref<{ now: Date; timeZone: string } | null>(null);
onMounted(() => {
  readerClock.value = {
    now: new Date(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
});

const lastMeasuredLabel = computed(() => {
  const then = props.lastMeasuredAt ? new Date(props.lastMeasuredAt) : null;
  if (!then || Number.isNaN(then.getTime())) {
    return t("serp.keywordsPage.filterBar.neverMeasured");
  }
  const clock = readerClock.value;
  if (!clock) return null;
  return t("serp.keywordsPage.filterBar.lastMeasured", {
    relative: relativeDayLabel(then, clock.now, clock.timeZone, locale.value),
  });
});
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-2">
      <div class="relative">
        <label for="keywords-search" class="sr-only">{{
          t("serp.keywordsPage.searchPlaceholder")
        }}</label>
        <Icon
          name="lucide:search"
          class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          id="keywords-search"
          :value="search"
          type="search"
          :placeholder="t('serp.keywordsPage.searchPlaceholder')"
          class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          @input="
            emit('update:search', ($event.target as HTMLInputElement).value)
          "
        />
      </div>

      <div
        class="flex h-8 overflow-hidden rounded-sm border border-border"
        role="group"
        :aria-label="t('serp.keywordsPage.statusFilterLabel')"
      >
        <button
          v-for="option in statusOptions"
          :key="option.value"
          type="button"
          class="px-3 text-xs transition-colors first:border-l-0 border-l border-border"
          :class="
            status === option.value
              ? 'bg-primary font-medium text-primary-foreground'
              : 'bg-secondary text-muted-foreground hover:text-foreground'
          "
          :aria-pressed="status === option.value"
          @click="emit('update:status', option.value)"
        >
          {{ option.label }}
        </button>
      </div>

      <Popover>
        <PopoverTrigger
          class="flex h-8 items-center gap-1.5 rounded-sm border border-border bg-secondary px-2.5 text-xs text-foreground"
        >
          <Icon
            name="lucide:sliders-horizontal"
            class="size-3.5"
            aria-hidden="true"
          />
          {{ t("serp.keywordsPage.filterBar.filters") }}
          <span
            v-if="activeFilterCount > 0"
            class="rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground"
            >{{ activeFilterCount }}</span
          >
        </PopoverTrigger>
        <PopoverContent align="start" class="w-64 space-y-3 p-3">
          <AppPrototypeSelectFilter
            :label="t('serp.keywordsPage.groupFilterLabel')"
            :model-value="group"
            :options="groupOptions"
            @update:model-value="emit('update:group', $event)"
          />
          <AppPrototypeSelectFilter
            :label="t('serp.keywordsPage.filterBar.frequencyLabel')"
            :model-value="frequency"
            :options="frequencyOptions"
            @update:model-value="
              emit('update:frequency', $event as FrequencyFilter)
            "
          />
        </PopoverContent>
      </Popover>

      <div v-if="countsUnavailable" class="ml-auto text-xs text-fg-2">—</div>
      <div v-else class="ml-auto text-xs text-muted-foreground">
        {{
          t("serp.keywordsPage.filterBar.countOfTotal", {
            visible: visibleCount,
            total: totalCount,
          })
        }}
        <template v-if="lastMeasuredLabel"> · {{ lastMeasuredLabel }}</template>
      </div>
    </div>

    <div
      v-if="activeFilterCount > 0"
      class="flex flex-wrap items-center gap-1.5"
    >
      <button
        v-if="group !== 'all'"
        type="button"
        class="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-[11px] text-foreground"
        :aria-label="t('serp.keywordsPage.filterBar.removeFilter')"
        @click="emit('update:group', 'all')"
      >
        {{
          t("serp.keywordsPage.filterBar.chipGroup", {
            value: labelFor(groupOptions, group),
          })
        }}
        <Icon name="lucide:x" class="size-3" aria-hidden="true" />
      </button>
      <button
        v-if="frequency !== 'all'"
        type="button"
        class="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-[11px] text-foreground"
        :aria-label="t('serp.keywordsPage.filterBar.removeFilter')"
        @click="emit('update:frequency', 'all')"
      >
        {{
          t("serp.keywordsPage.filterBar.chipFrequency", {
            value: labelFor(frequencyOptions, frequency),
          })
        }}
        <Icon name="lucide:x" class="size-3" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="px-1 text-[11px] text-primary hover:underline"
        @click="emit('reset')"
      >
        {{ t("serp.keywordsPage.filterBar.resetAll") }}
      </button>
    </div>
  </div>
</template>
