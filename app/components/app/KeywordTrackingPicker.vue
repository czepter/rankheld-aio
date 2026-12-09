<script setup lang="ts">
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";

export type PickerOption = { id: string; label: string; meta?: string };
export type PickerSection = { label?: string; options: PickerOption[] };

/* A field that opens a searchable list. The list is a combobox in a popover:
   the search box keeps the focus, the arrow keys move through the options. */
const props = defineProps<{
  /** Id of the field, so a label can point at it. */
  id: string;
  /** What the field shows. */
  text: string;
  /** The picked option, to mark it in the list. */
  selectedId: string | null;
  sections: PickerSection[];
  /** The "none" choice at the end of the list; left out when absent. */
  noneLabel?: string;
  searchPlaceholder: string;
  noHitsLabel: string;
  describedby?: string;
  /** Paths and URLs read better in the mono face; names do not. */
  mono?: boolean;
}>();
const emit = defineEmits<{ pick: [id: string | null] }>();

const open = ref(false);
const query = ref("");
const active = ref(0);
const listId = `${props.id}-list`;

const needle = computed(() => query.value.trim().toLowerCase());
const shown = computed(() =>
  props.sections
    .map((section) => ({
      label: section.label,
      options: section.options.filter(
        (option) =>
          !needle.value || option.label.toLowerCase().includes(needle.value),
      ),
    }))
    .filter((section) => section.options.length > 0),
);

/* The options in the order they are listed, "none" last. */
const flat = computed<Array<{ id: string | null; key: string }>>(() => [
  ...shown.value.flatMap((section) =>
    section.options.map((option) => ({
      id: option.id,
      key: `${props.id}-opt-${option.id}`,
    })),
  ),
  ...(props.noneLabel && !needle.value
    ? [{ id: null, key: `${props.id}-opt-none` }]
    : []),
]);
const indexOf = (id: string | null) =>
  flat.value.findIndex((entry) => entry.id === id);

watch(open, (isOpen) => {
  if (!isOpen) return;
  query.value = "";
  active.value = Math.max(0, indexOf(props.selectedId));
});
watch(query, () => {
  active.value = 0;
});

function pick(id: string | null) {
  emit("pick", id);
  open.value = false;
}

function onKeydown(event: KeyboardEvent) {
  const last = flat.value.length - 1;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    active.value = Math.min(last, active.value + 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    active.value = Math.max(0, active.value - 1);
  } else if (event.key === "Home") {
    event.preventDefault();
    active.value = 0;
  } else if (event.key === "End") {
    event.preventDefault();
    active.value = Math.max(0, last);
  } else if (event.key === "Enter") {
    event.preventDefault();
    const entry = flat.value[active.value];
    if (entry) pick(entry.id);
  }
}

watch(active, async () => {
  await nextTick();
  const entry = flat.value[active.value];
  if (entry)
    document.getElementById(entry.key)?.scrollIntoView({ block: "nearest" });
});

const optionClass = (isActive: boolean) =>
  `flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-[13px] ${
    isActive ? "bg-hover" : ""
  }`;
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        :id="id"
        type="button"
        class="flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-line bg-card px-3 text-left text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring"
        aria-haspopup="listbox"
        :aria-expanded="open"
        :aria-describedby="describedby"
      >
        <span
          class="min-w-0 truncate"
          :class="mono ? 'font-mono text-[13px]' : ''"
          >{{ text }}</span
        >
        <Icon
          name="lucide:chevrons-up-down"
          class="size-4 shrink-0 text-fg-3"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>
    <PopoverContent
      align="start"
      class="w-(--reka-popover-trigger-width) min-w-64 border-line bg-overlay p-0 text-fg"
    >
      <div class="flex items-center gap-2 border-b border-line px-3">
        <Icon
          name="lucide:search"
          class="size-4 shrink-0 text-fg-3"
          aria-hidden="true"
        />
        <input
          v-model="query"
          type="text"
          role="combobox"
          autocomplete="off"
          class="h-10 w-full min-w-0 bg-transparent text-sm text-fg outline-none placeholder:text-fg-3"
          :placeholder="searchPlaceholder"
          :aria-label="searchPlaceholder"
          aria-expanded="true"
          aria-autocomplete="list"
          :aria-controls="listId"
          :aria-activedescendant="flat[active]?.key"
          @keydown="onKeydown"
        />
      </div>
      <div :id="listId" role="listbox" class="max-h-64 overflow-y-auto p-1">
        <p
          v-if="flat.length === 0"
          class="px-2 py-3 text-center text-[13px] text-fg-2"
        >
          {{ noHitsLabel }}
        </p>
        <div
          v-for="section in shown"
          :key="section.label ?? 'main'"
          role="group"
          :aria-label="section.label"
        >
          <div
            v-if="section.label"
            class="px-2 pt-2 pb-1 text-xs font-medium text-fg-3"
            aria-hidden="true"
          >
            {{ section.label }}
          </div>
          <div
            v-for="option in section.options"
            :id="`${id}-opt-${option.id}`"
            :key="option.id"
            role="option"
            :aria-selected="option.id === selectedId"
            :class="optionClass(flat[active]?.id === option.id)"
            @mousemove="active = indexOf(option.id)"
            @click="pick(option.id)"
          >
            <Icon
              name="lucide:check"
              class="size-3.5 shrink-0"
              :class="option.id === selectedId ? 'text-fg' : 'invisible'"
              aria-hidden="true"
            />
            <span
              class="min-w-0 flex-1 truncate"
              :class="mono ? 'font-mono' : ''"
              >{{ option.label }}</span
            >
            <span v-if="option.meta" class="shrink-0 text-xs text-fg-2">{{
              option.meta
            }}</span>
          </div>
        </div>
        <template v-if="noneLabel && !needle">
          <div v-if="shown.length" class="my-1 border-t border-line" />
          <div
            :id="`${id}-opt-none`"
            role="option"
            :aria-selected="selectedId === null"
            :class="optionClass(flat[active]?.id === null)"
            @mousemove="active = indexOf(null)"
            @click="pick(null)"
          >
            <Icon
              name="lucide:check"
              class="size-3.5 shrink-0"
              :class="selectedId === null ? 'text-fg' : 'invisible'"
              aria-hidden="true"
            />
            <span class="flex-1">{{ noneLabel }}</span>
          </div>
        </template>
      </div>
    </PopoverContent>
  </Popover>
</template>
