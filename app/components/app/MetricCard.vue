<script setup lang="ts">
import { formatTrendChange } from "~/utils/prototype-format";

const props = defineProps<{
  label: string;
  value: string | number;
  change?: string | number;
  tone?: "default" | "success" | "danger" | "warning";
  /** Small muted line under the value/change, e.g. a coverage or basis note. Renders alongside `change`, not instead of it. */
  caption?: string;
  /** Explanation behind an (i) next to the label, opened on click. */
  info?: string;
  unit?: string;
  selectable?: boolean;
  selected?: boolean;
  accentColor?: string;
}>();

const emit = defineEmits<{
  toggle: [];
}>();

const toneClasses = {
  default: "text-muted-foreground",
  success: "text-success",
  danger: "text-destructive",
  warning: "text-warning",
};

const changeTone = (
  change: string | number | undefined,
  tone: "default" | "success" | "danger" | "warning" = "default",
) => {
  if (tone !== "default") {
    return toneClasses[tone];
  }

  if (typeof change === "number" && change !== 0) {
    return change > 0 ? toneClasses.success : toneClasses.danger;
  }

  return toneClasses.default;
};

// Every delta in the app reads the same: arrow + sign + number. Numbers are
// formatted here; preformatted strings only get the arrow they are missing.
const displayChange = (change: string | number) => {
  if (typeof change === "number") return formatTrendChange(change);
  const trimmed = change.trim();
  if (/^[↑↓]/.test(trimmed)) return trimmed;
  if (trimmed.startsWith("+")) return `↑ ${trimmed}`;
  if (/^[-−]/.test(trimmed)) return `↓ ${trimmed}`;
  return change;
};

const accentColor = computed(() => props.accentColor ?? "var(--primary)");

const cardClass = computed(() => [
  "flex flex-col gap-0.5 bg-card px-4 py-4 text-left transition-all",
  props.selectable
    ? "group cursor-pointer hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    : "",
  props.selected ? "bg-secondary/70" : "",
]);

const cardStyle = computed(() =>
  props.selectable && props.selected
    ? {
        borderColor: accentColor.value,
        boxShadow: `inset 0 3px 0 ${accentColor.value}`,
      }
    : undefined,
);

const checkboxStyle = computed(() => ({
  borderColor: accentColor.value,
  backgroundColor: props.selected ? accentColor.value : "transparent",
}));

const onToggle = () => {
  if (props.selectable) emit("toggle");
};

// The card itself is a <button> when selectable, so the (i) trigger is a span
// with its own click/keyboard handling that never reaches the card's toggle.
const infoOpen = ref(false);
</script>

<template>
  <component
    :is="selectable ? 'button' : 'div'"
    :type="selectable ? 'button' : undefined"
    :aria-pressed="selectable ? selected : undefined"
    :class="cardClass"
    :style="cardStyle"
    @click="onToggle"
  >
    <!-- Marker and value share the first line; the label sits under them. -->
    <div class="flex items-center gap-2.5">
      <span
        v-if="selectable"
        class="inline-flex size-7 shrink-0 items-center justify-center rounded-sm border"
        :style="checkboxStyle"
        aria-hidden="true"
      >
        <Icon
          v-if="selected"
          name="lucide:check"
          class="size-3.5 text-primary-foreground"
        />
      </span>
      <p
        class="text-2xl font-semibold tracking-tight tabular-nums text-foreground"
      >
        {{ value
        }}<span
          v-if="unit"
          class="ml-1 text-sm font-normal text-muted-foreground"
          >{{ unit }}</span
        >
      </p>
    </div>
    <div class="flex items-center gap-1.5">
      <p class="text-[13px] font-medium text-foreground">
        {{ label }}
      </p>
      <Popover v-if="info" v-model:open="infoOpen">
        <PopoverTrigger as-child>
          <span
            role="button"
            tabindex="0"
            :aria-label="`Info: ${label}`"
            class="inline-flex text-muted-foreground opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            @click.stop
            @keydown.enter.stop.prevent="infoOpen = !infoOpen"
            @keydown.space.stop.prevent="infoOpen = !infoOpen"
          >
            <Icon name="lucide:info" class="size-3.5" aria-hidden="true" />
          </span>
        </PopoverTrigger>
        <PopoverContent class="w-64 p-3 text-xs" @click.stop>
          {{ info }}
        </PopoverContent>
      </Popover>
    </div>
    <div v-if="change !== undefined" class="mt-0.5 text-xs">
      <span :class="changeTone(change, tone)">
        {{ displayChange(change) }}
      </span>
    </div>
    <p v-if="caption" class="text-xs text-muted-foreground">
      {{ caption }}
    </p>
  </component>
</template>
