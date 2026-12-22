<script setup lang="ts">
import {
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle,
} from "reka-ui";

/*
 * The question before somebody loses access, with what happens listed. An alert
 * dialog: it opens on "cancel", not on the destructive button.
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    lead: string;
    rows: { icon: string; text: string }[];
    confirmLabel: string;
    /* Removing is destructive; handing the property over is not. */
    confirmVariant?: "default" | "destructive";
    pending?: boolean;
    error?: string;
  }>(),
  { confirmVariant: "destructive" },
);
const emit = defineEmits<{
  "update:open": [value: boolean];
  confirm: [];
  /* Focus goes back to where it was; the owner of the dialog may redirect it. */
  closed: [event: Event];
}>();

const { t } = useI18n();
</script>

<template>
  <AlertDialogRoot :open="open" @update:open="emit('update:open', $event)">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-50 bg-black/50" />
      <AlertDialogContent
        class="fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-card p-5 wrap-anywhere shadow-card ring-1 ring-line"
        @close-auto-focus="emit('closed', $event)"
      >
        <AlertDialogTitle class="font-serif text-[21px] leading-tight text-fg">
          {{ title }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-fg-2">
          {{ lead }}
        </AlertDialogDescription>
        <ul class="mt-3 divide-y divide-line-soft border-y border-line-soft">
          <li
            v-for="row in rows"
            :key="row.text"
            class="flex gap-3 py-2.5 text-sm text-fg"
          >
            <Icon
              :name="row.icon"
              class="mt-0.5 size-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
            <span>{{ row.text }}</span>
          </li>
        </ul>
        <p v-if="error" class="mt-3 text-sm text-destructive" role="alert">
          {{ error }}
        </p>
        <div class="mt-5 flex flex-wrap justify-end gap-2">
          <AlertDialogCancel as-child>
            <Button variant="outline" class="max-sm:h-11" :disabled="pending">
              {{ t("members.cancel") }}
            </Button>
          </AlertDialogCancel>
          <Button
            :variant="props.confirmVariant"
            class="h-auto min-h-9 max-w-full whitespace-normal max-sm:min-h-11"
            :loading="pending"
            @click="emit('confirm')"
          >
            {{ confirmLabel }}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
