<script setup lang="ts">
/*
 * An address of a page Rankheld does not control (RANKH-55): always text, a
 * link only for a plain `http(s)` address that was kept whole.
 */
import { computed } from "vue";

import {
  cleanForeignText,
  EXTERNAL_LINK_REL,
  safeExternalHref,
} from "~~/shared/utils/foreign-content";

const props = defineProps<{ url: string; cut?: boolean }>();

const href = computed(() => (props.cut ? null : safeExternalHref(props.url)));
const shown = computed(() =>
  cleanForeignText(props.url).replace(/^https?:\/\/(www\.)?/i, ""),
);
</script>

<template>
  <a
    v-if="href"
    :href="href"
    target="_blank"
    :rel="EXTERNAL_LINK_REL"
    :title="shown"
    class="block truncate font-mono text-[13px] text-blue-ink no-underline hover:underline"
    >{{ shown }}</a
  >
  <span
    v-else
    :title="shown"
    class="block truncate font-mono text-[13px] text-fg-2"
    >{{ shown }}</span
  >
</template>
