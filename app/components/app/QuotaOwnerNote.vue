<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";

/* Whose limit a paid action counts against, said to an editor of a shared
   property. The owner spends their own and needs no note. */
const { t } = useI18n();
const { role, ownerName } = useProjectCapabilities();
</script>

<template>
  <p
    v-if="role === 'editor' && ownerName"
    class="mt-2 w-full text-[12.5px] text-fg-3"
    data-quota-owner
  >
    {{ t("members.quotaShort", { owner: ownerName }) }}
  </p>
</template>
