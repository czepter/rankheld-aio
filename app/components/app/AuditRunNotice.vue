<script setup lang="ts">
import { runChip, runNotice } from "~/utils/audit-model";
import type { AuditRunDto } from "~~/shared/types/audit";

/* Why a run shows less than a reader would expect. Draws nothing otherwise. */
const props = defineProps<{ projectId: string; run: AuditRunDto }>();

const localePath = useLocalePath();
const notice = computed(() => runNotice(props.run));
const chip = computed(() => runChip(props.run));
</script>

<template>
  <RhCard v-if="notice">
    <div class="flex flex-wrap items-center gap-2.5">
      <RhChip :tone="chip.tone">{{ $t(chip.key) }}</RhChip>
      <h2 class="text-[15px] font-medium text-fg">
        {{ $t(notice.titleKey, notice.params, notice.plural) }}
      </h2>
    </div>
    <p class="mt-2 max-w-[720px] text-sm break-words text-fg-2">
      {{ $t(notice.textKey, notice.params, notice.plural) }}
    </p>
    <AppCapabilityGate v-if="notice.gscLink" capability="google.connect">
      <p class="mt-3 text-sm">
        <NuxtLink
          :to="localePath(`/project/${projectId}/gsc-select`)"
          class="rh-link"
        >
          {{ $t("audit.connectSearchConsole") }}
        </NuxtLink>
      </p>
    </AppCapabilityGate>
  </RhCard>
</template>
