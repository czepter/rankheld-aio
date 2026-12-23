<script setup lang="ts">
/* Everything but the breadcrumbs goes straight to the form. */
defineOptions({ inheritAttrs: false });

defineProps<{
  crumbs: Array<{ label: string; to?: string }>;
}>();
</script>

<template>
  <div class="prototype-screen min-w-0 overflow-hidden">
    <AppPrototypePageHeader :title="$t('gscSelect.title')" :crumbs="crumbs" />

    <section class="prototype-content w-full max-w-3xl space-y-4">
      <AppGscPropertySelectForm v-bind="$attrs" heading-tag="h2" />
    </section>
  </div>
</template>
