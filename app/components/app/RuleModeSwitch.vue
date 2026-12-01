<script setup lang="ts">
/* "Einfach | Verschachtelt" above the conditions of the drawer editor. */
const simple = defineModel<boolean>("simple", { required: true });
defineProps<{
  /** The rules have subgroups, so "Einfach" cannot show them. */
  simpleBlocked?: boolean;
}>();

const reasonId = useId();
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <span class="text-[13px] text-fg-2">
      {{ $t("detail.rules.conditions") }}
    </span>
    <RhMetricSeg
      :model-value="simple ? 'simple' : 'nested'"
      :label="$t('detail.rules.editorMode')"
      :options="[
        {
          key: 'simple',
          label: $t('detail.rules.simple'),
          disabled: simpleBlocked,
          describedBy: simpleBlocked ? reasonId : undefined,
        },
        { key: 'nested', label: $t('detail.rules.nested') },
      ]"
      @update:model-value="simple = $event === 'simple'"
    />
    <p v-if="simpleBlocked" :id="reasonId" class="basis-full text-xs text-fg-2">
      {{ $t("detail.rules.simpleBlocked") }}
    </p>
  </div>
</template>
