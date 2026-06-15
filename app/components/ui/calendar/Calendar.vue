<script setup lang="ts">
import type { CalendarRootEmits, CalendarRootProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { reactiveOmit } from "@vueuse/core";
import {
  CalendarCell,
  CalendarCellTrigger,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHead,
  CalendarGridRow,
  CalendarHeadCell,
  CalendarHeader,
  CalendarHeading,
  CalendarNext,
  CalendarPrev,
  CalendarRoot,
  useForwardPropsEmits,
} from "reka-ui";

const props = withDefaults(
  defineProps<CalendarRootProps & { class?: HTMLAttributes["class"] }>(),
  {
    weekdayFormat: "short",
    fixedWeeks: true,
  },
);
const emits = defineEmits<CalendarRootEmits>();

const delegatedProps = reactiveOmit(props, "class");
const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <CalendarRoot
    v-slot="{ grid, weekDays }"
    data-slot="calendar"
    v-bind="forwarded"
    :class="cn('rounded-md bg-card p-3 text-card-foreground', props.class)"
  >
    <CalendarHeader class="relative mb-3 flex items-center justify-center">
      <CalendarPrev
        class="absolute left-0 inline-flex size-8 items-center justify-center rounded-sm border border-border bg-background text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
        aria-label="Vorheriger Monat"
      >
        <Icon name="lucide:chevron-left" class="size-4" aria-hidden="true" />
      </CalendarPrev>
      <CalendarHeading class="text-sm font-medium" />
      <CalendarNext
        class="absolute right-0 inline-flex size-8 items-center justify-center rounded-sm border border-border bg-background text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
        aria-label="Nächster Monat"
      >
        <Icon name="lucide:chevron-right" class="size-4" aria-hidden="true" />
      </CalendarNext>
    </CalendarHeader>

    <div class="space-y-4">
      <CalendarGrid
        v-for="month in grid"
        :key="month.value.toString()"
        class="w-full border-collapse"
      >
        <CalendarGridHead>
          <CalendarGridRow class="grid grid-cols-7">
            <CalendarHeadCell
              v-for="day in weekDays"
              :key="day"
              class="flex h-8 items-center justify-center text-[0.8rem] font-normal text-muted-foreground"
            >
              {{ day }}
            </CalendarHeadCell>
          </CalendarGridRow>
        </CalendarGridHead>
        <CalendarGridBody>
          <CalendarGridRow
            v-for="(weekDates, index) in month.rows"
            :key="`week-${index}`"
            class="mt-1 grid grid-cols-7"
          >
            <CalendarCell
              v-for="weekDate in weekDates"
              :key="weekDate.toString()"
              :date="weekDate"
              class="relative flex size-9 items-center justify-center p-0 text-center text-sm"
            >
              <CalendarCellTrigger
                v-slot="{ dayValue, disabled, selected, today, outsideView }"
                :day="weekDate"
                :month="month.value"
                class="inline-flex size-8 items-center justify-center rounded-sm text-sm transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[selected]:bg-primary data-[selected]:text-primary-foreground data-[today]:border data-[today]:border-primary/60 data-[outside-view]:text-muted-foreground/45 disabled:pointer-events-none disabled:opacity-50"
                :class="{
                  'pointer-events-none opacity-40': disabled,
                  'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground':
                    selected,
                  'border border-primary/60': today && !selected,
                  'text-muted-foreground/45': outsideView,
                }"
              >
                {{ dayValue }}
              </CalendarCellTrigger>
            </CalendarCell>
          </CalendarGridRow>
        </CalendarGridBody>
      </CalendarGrid>
    </div>
  </CalendarRoot>
</template>
