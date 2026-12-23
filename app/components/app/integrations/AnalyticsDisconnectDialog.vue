<script setup lang="ts">
import { apiError, formatDate } from "~/utils/analytics-ui";

/**
 * Ends a connection. The stored days are kept or deleted, so the question is
 * asked whenever there are any.
 */
const props = defineProps<{
  open: boolean;
  projectId: string;
  mode: "disconnect" | "source" | "site";
  source: string;
  google: boolean;
  /** Off: the text does not promise a later connect. */
  canConnect?: boolean;
  days: number;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();

const { t, locale } = useI18n();
const choice = ref<"keep" | "delete">("keep");
const pending = ref(false);
const error = ref("");

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    choice.value = "keep";
    error.value = "";
  },
);

const title = computed(() => {
  if (props.mode === "source") return t("analyticsUi.disconnect.switchTitle");
  if (props.mode === "site") {
    return t(
      props.google
        ? "analyticsUi.disconnect.propertyTitle"
        : "analyticsUi.disconnect.websiteTitle",
    );
  }
  return t("analyticsUi.disconnect.title", { source: props.source });
});

const intro = computed(() =>
  props.google
    ? t("analyticsUi.disconnect.google")
    : t("analyticsUi.disconnect.separated", { source: props.source }),
);

const options = computed(() => {
  const today = formatDate(new Date().toISOString(), locale.value);
  const keep = {
    disconnect: t(
      props.canConnect
        ? "analyticsUi.disconnect.keepDisconnect"
        : "analyticsUi.disconnect.keepOnly",
      { date: today },
    ),
    source: t("analyticsUi.disconnect.keepSwitch"),
    site: t("analyticsUi.disconnect.keepSite"),
  }[props.mode];
  return [
    { value: "keep", label: t("analyticsUi.disconnect.keep"), text: keep },
    {
      value: "delete",
      label: t("analyticsUi.disconnect.delete"),
      text: t(
        props.mode === "disconnect"
          ? "analyticsUi.disconnect.deleteDisconnect"
          : "analyticsUi.disconnect.deleteSwitch",
      ),
    },
  ] as const;
});

const confirmLabel = computed(() =>
  props.mode === "disconnect"
    ? t("analyticsUi.disconnect.confirm")
    : t("analyticsUi.disconnect.confirmSource", { source: props.source }),
);

async function confirm() {
  pending.value = true;
  error.value = "";
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/analytics-connect`,
      {
        method: "DELETE",
        body: { deleteData: props.days > 0 && choice.value === "delete" },
      },
    );
    /* The parent reads the mode in `done`, so the dialog closes after it. */
    emit("done");
    emit("update:open", false);
  } catch (failure) {
    error.value =
      apiError(failure).messages?.de ?? t("analyticsUi.disconnect.failed");
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription>
          {{ intro }}
          <template v-if="days > 0">
            {{ t("analyticsUi.disconnect.what", { days }) }}
          </template>
        </DialogDescription>
      </DialogHeader>

      <fieldset v-if="days > 0" class="space-y-3">
        <legend class="sr-only">{{ title }}</legend>
        <label
          v-for="option in options"
          :key="option.value"
          class="flex cursor-pointer items-start gap-3 rounded-lg border p-3"
          :class="choice === option.value ? 'border-blue' : 'border-line'"
        >
          <input
            v-model="choice"
            type="radio"
            name="analytics-stored-days"
            class="mt-1"
            :value="option.value"
          />
          <span class="min-w-0">
            <span class="block text-sm font-medium text-fg">
              {{ option.label }}
            </span>
            <span class="mt-0.5 block text-sm text-fg-2">
              {{ option.text }}
            </span>
          </span>
        </label>
      </fieldset>

      <p v-if="error" class="text-sm text-destructive" role="alert">
        {{ error }}
      </p>

      <DialogFooter>
        <Button
          variant="outline"
          :disabled="pending"
          @click="emit('update:open', false)"
        >
          {{ t("analyticsUi.common.cancel") }}
        </Button>
        <Button variant="destructive" :loading="pending" @click="confirm">
          {{ confirmLabel }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
