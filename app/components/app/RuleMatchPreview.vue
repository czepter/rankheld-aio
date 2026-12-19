<script setup lang="ts">
import { formatCount } from "~~/shared/utils/detail-format";

/* What the drafted rules match right now: the count and the first four. */
const props = defineProps<{
  /** False while no condition has a term. */
  valid: boolean;
  names: string[];
  capped: boolean;
  /** The candidates could not be loaded, so nothing can be counted. */
  unavailable?: boolean;
  noun: "queries" | "pages";
}>();

const { locale } = useI18n();
const SHOWN = 4;
const shown = computed(() => props.names.slice(0, SHOWN));
const rest = computed(() => props.names.length - shown.value.length);
</script>

<template>
  <div
    class="mt-1.5 rounded-xl bg-card px-4 py-3.5 text-[13.5px] text-fg-2 shadow-card"
    aria-live="polite"
  >
    <p v-if="unavailable">{{ $t("detail.rules.previewUnavailable") }}</p>
    <p v-else-if="!valid">{{ $t("detail.rules.noValidRule") }}</p>
    <template v-else>
      <p class="mb-1.5 text-sm text-fg">
        {{
          $t(
            `detail.rules.matches.${noun}`,
            {
              count: `${capped ? "≥ " : ""}${formatCount(names.length, locale)}`,
            },
            names.length,
          )
        }}
      </p>
      <ul>
        <li v-for="name in shown" :key="name" class="truncate py-[3px]">
          {{ name }}
        </li>
      </ul>
      <p v-if="rest > 0" class="py-[3px]">
        {{ $t("detail.rules.more", { count: formatCount(rest, locale) }) }}
      </p>
    </template>
  </div>
</template>
