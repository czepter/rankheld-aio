<script setup lang="ts">
/* Above a keyword table: what can be done with the ticked rows. */
withDefaults(
  defineProps<{
    count: number;
    /** A save is running. */
    saving?: boolean;
  }>(),
  { saving: false },
);
const emit = defineEmits<{ save: []; track: []; clear: [] }>();

const { t } = useI18n();

const BUTTON =
  "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md bg-raised px-[11px] text-[13px] font-medium text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50";
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-2 border-b border-line px-3.5 py-2.5"
    data-selection-bar
  >
    <template v-if="count > 0">
      <span class="mr-1 text-[13.5px] text-fg" aria-live="polite">
        {{ t("research.shared.selected", { count }) }}
      </span>
      <AppCapabilityGate capability="project.write"
        ><button
          type="button"
          :class="BUTTON"
          :disabled="saving"
          @click="emit('save')"
        >
          {{ t("research.shared.save") }}
        </button></AppCapabilityGate
      >
      <AppCapabilityGate capability="project.spend"
        ><button type="button" :class="BUTTON" @click="emit('track')">
          {{ t("research.shared.track") }}
        </button></AppCapabilityGate
      >
    </template>
    <slot />
    <button
      v-if="count > 0"
      type="button"
      class="ml-auto cursor-pointer text-[13px] text-blue underline decoration-blue/40 underline-offset-[3px]"
      @click="emit('clear')"
    >
      {{ t("research.shared.clearSelection") }}
    </button>
  </div>
</template>
