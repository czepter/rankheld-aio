<script setup lang="ts">
import type { AuditRequestError } from "~/utils/audit-model";

/* A refused request, with the way out where there is one. */
defineProps<{
  projectId: string;
  error: AuditRequestError;
  /** The audit that is in the way, if it is known. */
  activeRunId?: string | null;
}>();

const localePath = useLocalePath();
</script>

<template>
  <div class="text-sm text-red" role="alert">
    <p class="break-words">{{ $t(error.key, error.params) }}</p>
    <AppCapabilityGate v-if="error.gscLink" capability="google.connect">
      <p class="mt-1.5">
        <NuxtLink
          :to="localePath(`/project/${projectId}/gsc-select`)"
          class="rh-link"
        >
          {{ $t("audit.connectSearchConsole") }}
        </NuxtLink>
      </p>
    </AppCapabilityGate>
    <p v-else-if="error.runActive && activeRunId" class="mt-1.5">
      <NuxtLink
        :to="localePath(`/project/${projectId}/onpage/audit/${activeRunId}`)"
        class="rh-link"
      >
        {{ $t("audit.openActiveRun") }}
      </NuxtLink>
    </p>
  </div>
</template>
