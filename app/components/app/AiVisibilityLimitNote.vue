<script setup lang="ts">
/*
 * Why the paid buttons of an AI visibility view are grey, once per view.
 * "Fortsetzen" of every paused question and "KI-Suchen bestätigen" share the
 * project's limits, so one note speaks for all of them, with the texts and
 * the way out of every other paid button (`AppPaidActionConfirm` with
 * `block-note`). The grey buttons point here with `aria-describedby`.
 */
import { computed } from "vue";

import { useStandingLimit, type PaidAction } from "~/composables/usePaidAction";
import { AI_VISIBILITY_LIMIT_NOTE_ID } from "~/utils/ai-visibility";

const props = defineProps<{ projectId: string }>();

const blocked = useStandingLimit(props.projectId);

/* A bar that never opens: only its note while closed is drawn. */
const action = computed<PaidAction>(() => ({
  phase: "closed",
  estimate: null,
  priceChange: null,
  error: null,
  blocked: blocked.value,
  limit: null,
  warning: null,
  open: () => {},
  confirm: () => {},
  cancel: () => {},
}));
</script>

<template>
  <div v-if="blocked" :id="AI_VISIBILITY_LIMIT_NOTE_ID" data-limit-note>
    <AppPaidActionConfirm :action="action" title="" verb="" block-note />
  </div>
</template>
