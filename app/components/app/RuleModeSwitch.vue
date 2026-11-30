<script setup lang="ts">
/* "Einfach | Verschachtelt" above the conditions of the drawer editor. */
const simple = defineModel<boolean>("simple", { required: true });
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
        { key: 'simple', label: $t('detail.rules.simple') },
        { key: 'nested', label: $t('detail.rules.nested') },
      ]"
      @update:model-value="simple = $event === 'simple'"
    />
  </div>
</template>
