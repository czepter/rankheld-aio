<script setup lang="ts">
/* A table before its first load: the title, one button, the price under it. */
import type { PaidAction } from "~/composables/usePaidAction";

defineProps<{
  title: string;
  button: string;
  action: PaidAction;
  confirmTitle: string;
  disabled: boolean;
}>();

const emit = defineEmits<{ load: [] }>();

const { t } = useI18n();
</script>

<template>
  <div>
    <RhCard>
      <div class="flex items-center justify-between gap-4">
        <h2 class="text-[15px] font-medium text-fg">{{ title }}</h2>
        <AppCapabilityGate capability="project.spend" :label="button"
          ><RhButton
            variant="secondary"
            :disabled="disabled"
            @click="emit('load')"
          >
            {{ button }}
          </RhButton></AppCapabilityGate
        >
      </div>
    </RhCard>
    <AppPaidActionConfirm
      class="mt-2"
      :action="action"
      :title="confirmTitle"
      :verb="t('research.backlinks.confirm.load')"
      :up-to="false"
    />
  </div>
</template>
