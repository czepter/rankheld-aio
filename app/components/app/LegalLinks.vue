<!-- Imprint and privacy policy of this instance, as far as configured. -->
<script setup lang="ts">
/* `muted` is the quieter look for the foot of the app's navigation. */
defineProps<{ muted?: boolean }>();

const { t } = useI18n();
const config = useRuntimeConfig().public;

const links = [
  { key: "imprint", url: config.legalImprintUrl },
  { key: "privacy", url: config.legalPrivacyUrl },
].filter((link) => /^https?:\/\//i.test(String(link.url ?? "")));
</script>

<template>
  <p v-if="links.length" class="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
    <a
      v-for="link in links"
      :key="link.key"
      :href="String(link.url)"
      target="_blank"
      rel="noopener"
      :class="
        muted
          ? 'rounded-sm text-muted-foreground underline underline-offset-[3px] hover:text-fg focus-visible:outline-2 focus-visible:outline-ring'
          : 'rh-link'
      "
    >
      {{ t(`legal.${link.key}`) }}
    </a>
  </p>
</template>
