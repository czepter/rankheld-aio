<script setup lang="ts">
/*
 * A list of values with search: known values are suggested, anything typed can
 * be added as well. Commas stay part of a value, since page addresses can hold
 * them.
 */
const props = defineProps<{
  id: string;
  label: string;
  placeholder: string;
  suggestions: readonly string[];
  /** Shows a value in the list, e.g. a page address as its path. */
  format?: (value: string) => string;
  /** Turns free text that is no suggestion into the value to store. */
  resolve?: (typed: string) => string;
  max?: number;
}>();
const values = defineModel<string[]>({ required: true });

const { t } = useI18n();
const query = ref("");
const focused = ref(false);
const active = ref(-1);

const show = (value: string) => props.format?.(value) ?? value;
const norm = (value: string) => value.trim().toLowerCase();
const full = computed(
  () => props.max !== undefined && values.value.length >= props.max,
);

/* What was typed means a suggestion when it names one, by its value or by what
   the list shows for it (a page's path). */
function suggestionFor(text: string) {
  const needle = norm(text);
  if (!needle) return undefined;
  const meant = props.resolve ? norm(props.resolve(text.trim())) : needle;
  return props.suggestions.find(
    (value) =>
      norm(value) === needle ||
      norm(show(value)) === needle ||
      norm(value) === meant,
  );
}
const resolved = (text: string) =>
  suggestionFor(text) ?? props.resolve?.(text.trim()) ?? text.trim();

const options = computed(() => {
  const needle = norm(query.value);
  const taken = new Set(values.value.map(norm));
  const known = props.suggestions
    .filter((value) => !taken.has(norm(value)))
    .filter(
      (value) =>
        !needle ||
        norm(show(value)).includes(needle) ||
        norm(value).includes(needle),
    )
    .slice(0, 8)
    .map((value) => ({ value, label: show(value), typed: false }));
  const typed = query.value.trim();
  const value = resolved(typed);
  const exact = suggestionFor(typed) !== undefined;
  return typed && !exact && !taken.has(norm(value))
    ? [
        ...known,
        {
          value,
          label: t("measures.form.add", { value: typed }),
          typed: true,
        },
      ]
    : known;
});
const listOpen = computed(
  () => focused.value && !full.value && options.value.length > 0,
);

function add(value: string) {
  const next = value.trim();
  if (!next || full.value) return;
  if (!values.value.some((entry) => norm(entry) === norm(next))) {
    values.value = [...values.value, next];
  }
  query.value = "";
  active.value = -1;
}

/** What was typed and not yet added is meant too. */
const commit = () => add(resolved(query.value));
defineExpose({ commit });

const remove = (value: string) => {
  values.value = values.value.filter((entry) => entry !== value);
};

function onEnter() {
  /* A highlighted option that is not on screen is not meant. */
  const pick = listOpen.value ? options.value[active.value] : undefined;
  if (pick) add(pick.value);
  else commit();
}

function move(step: number) {
  if (!options.value.length || full.value) return;
  /* An arrow key brings a closed list back. */
  if (!listOpen.value) {
    focused.value = true;
    active.value = -1;
  }
  const count = options.value.length;
  active.value =
    active.value === -1 && step < 0
      ? count - 1
      : (active.value + step + count) % count;
  /* The list scrolls: keep the chosen option in view. */
  void nextTick(() =>
    document
      .getElementById(`${props.id}-option-${active.value}`)
      ?.scrollIntoView({ block: "nearest" }),
  );
}

/* Escape closes the list; the drawer around it only gets the key when there is
   no list to close. */
function onEscape(event: KeyboardEvent) {
  if (!listOpen.value) return;
  event.preventDefault();
  event.stopPropagation();
  focused.value = false;
  active.value = -1;
}

function onBlur() {
  focused.value = false;
  commit();
}
</script>

<template>
  <div class="grid gap-1.5 text-sm">
    <label :for="id" class="font-medium">{{ label }}</label>
    <ul v-if="values.length" class="flex flex-wrap gap-1.5">
      <li v-for="value in values" :key="value">
        <button
          type="button"
          class="inline-flex min-h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-raised px-2.5 text-[12.5px] hover:bg-btn-hover focus-visible:outline-2 focus-visible:outline-ring"
          :aria-label="t('measures.form.remove', { value: show(value) })"
          @click="remove(value)"
        >
          <span class="truncate">{{ show(value) }}</span>
          <Icon name="lucide:x" class="size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <div class="relative">
      <input
        :id="id"
        v-model="query"
        type="text"
        role="combobox"
        autocomplete="off"
        :placeholder="placeholder"
        :disabled="full"
        :aria-expanded="listOpen"
        :aria-controls="`${id}-list`"
        aria-autocomplete="list"
        :aria-activedescendant="
          active >= 0 ? `${id}-option-${active}` : undefined
        "
        class="h-[34px] w-full min-w-0 rounded-md border border-line bg-card px-3 text-sm text-fg outline-none placeholder:text-fg-3 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
        @focus="focused = true"
        @blur="onBlur"
        @input="
          active = -1;
          focused = true;
        "
        @keydown.enter.prevent="onEnter"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.esc="onEscape"
      />
      <ul
        v-show="listOpen"
        :id="`${id}-list`"
        role="listbox"
        :aria-label="label"
        class="absolute inset-x-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-md border border-line bg-overlay p-1 shadow-md"
      >
        <li
          v-for="(option, index) in options"
          :id="`${id}-option-${index}`"
          :key="option.value"
          role="option"
          :aria-selected="index === active"
          class="cursor-pointer truncate rounded-sm px-2 py-1.5"
          :class="index === active ? 'bg-raised' : 'hover:bg-raised'"
          @mousedown.prevent="add(option.value)"
        >
          {{ option.label }}
        </li>
      </ul>
    </div>
  </div>
</template>
