<script setup lang="ts">
/* The owner's switch for every mail about a property (RANKH-81, stage 3). Only
   the owner is shown it; the server refuses everybody else. */
const props = defineProps<{
  projectId: string;
  property: string;
  email: string;
}>();

const { t } = useI18n();
const { $toast } = useNuxtApp();
const base = `/api/projects/${encodeURIComponent(props.projectId)}/mails`;

const state = useAsyncData(
  `project-mails:${props.projectId}`,
  () => $fetch<{ enabled: boolean }>(base),
  /* Never from an earlier visit: a hand-over sets the switch back on. */
  { server: false, lazy: true, getCachedData: () => undefined },
);
const enabled = computed(() => state.data.value?.enabled ?? true);
const known = computed(
  () => state.data.value !== null && state.data.value !== undefined,
);
const saving = ref(false);

async function toggle(next: boolean) {
  if (saving.value || next === enabled.value) return;
  saving.value = true;
  try {
    state.data.value = await $fetch<{ enabled: boolean }>(base, {
      method: "PUT",
      body: { enabled: next },
    });
  } catch {
    $toast.error(t("members.toast.failed"));
    await state.refresh();
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <RhCard v-if="known" data-project-mails>
    <div class="flex items-center gap-4">
      <div class="min-w-0 flex-1 wrap-anywhere">
        <h3
          class="flex flex-wrap items-center gap-2 text-[15px] font-medium text-fg"
        >
          {{ t("members.mails.title", { property }) }}
          <RhChip v-if="!enabled" tone="warn">
            {{ t("members.mails.off") }}
          </RhChip>
        </h3>
        <p class="mt-1.5 text-sm text-fg-2">
          {{
            enabled
              ? t("members.mails.on", { email })
              : t("members.mails.offText")
          }}
        </p>
      </div>
      <!-- The label makes the whole 44 px square a target on a phone. -->
      <label class="-m-3 flex shrink-0 cursor-pointer items-center p-3">
        <Switch
          :model-value="enabled"
          :aria-disabled="saving || undefined"
          class="aria-disabled:opacity-50"
          :aria-label="t('members.mails.title', { property })"
          @update:model-value="toggle"
        />
      </label>
    </div>
  </RhCard>
</template>
