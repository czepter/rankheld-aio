<script setup lang="ts">
/* The quiet red link at the end of a group's rail, with a confirm step. */
const props = defineProps<{
  name: string;
  /** DELETE endpoint of the group. */
  endpoint: string;
  backTo: string;
}>();

const { t } = useI18n();

const confirming = ref(false);
const deleting = ref(false);
const failed = ref(false);

async function deleteGroup() {
  deleting.value = true;
  failed.value = false;
  try {
    await $fetch(props.endpoint, { method: "DELETE" });
    await navigateTo(props.backTo);
  } catch {
    deleting.value = false;
    failed.value = true;
  }
}

const cancel = () => {
  confirming.value = false;
  failed.value = false;
};
</script>

<template>
  <div class="min-w-0">
    <div v-if="confirming" class="space-y-2.5">
      <p class="text-sm break-words text-fg-2">
        {{ t("detail.group.deleteConfirm", { name }) }}
      </p>
      <p v-if="failed" role="alert" class="text-sm text-red">
        {{ t("detail.group.deleteError") }}
      </p>
      <div class="flex flex-wrap gap-2">
        <RhButton
          variant="secondary"
          class="!text-red"
          :disabled="deleting"
          @click="deleteGroup"
        >
          {{ t("detail.group.deleteConfirmButton") }}
        </RhButton>
        <RhButton variant="secondary" :disabled="deleting" @click="cancel">
          {{ t("detail.common.cancel") }}
        </RhButton>
      </div>
    </div>
    <button
      v-else
      type="button"
      class="cursor-pointer text-[13.5px] text-red underline underline-offset-[3px]"
      @click="confirming = true"
    >
      {{ t("detail.group.delete") }}
    </button>
  </div>
</template>
