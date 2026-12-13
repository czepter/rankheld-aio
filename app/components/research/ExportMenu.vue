<script setup lang="ts">
/* "Exportieren": a CSV download, or the same rows for a spreadsheet. */
import { ref } from "vue";

import { downloadFile } from "~/utils/download-file";

const props = defineProps<{
  /** The route's answer in the asked format. */
  load: (format: "csv" | "tsv") => Promise<Blob>;
  fileName: string;
  /** What the file holds, when it is not everything. */
  note?: string | null;
  disabled?: boolean;
}>();

const { t } = useI18n();
const open = ref(false);
const busy = ref(false);
const message = ref<{ text: string; failed: boolean } | null>(null);

async function run(format: "csv" | "tsv") {
  if (busy.value) return;
  busy.value = true;
  message.value = null;
  try {
    const file = await props.load(format);
    if (format === "csv") {
      downloadFile(file, `${props.fileName}.csv`);
      open.value = false;
    } else {
      await navigator.clipboard.writeText(await file.text());
      message.value = { text: t("research.shared.copied"), failed: false };
    }
  } catch {
    message.value = { text: t("research.shared.exportFailed"), failed: true };
  } finally {
    busy.value = false;
  }
}

const ITEM =
  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-fg hover:bg-raised disabled:cursor-default disabled:opacity-50";
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md bg-raised px-[11px] text-[13px] font-medium text-fg hover:bg-btn-hover disabled:cursor-default disabled:opacity-50"
        :disabled="disabled"
        data-export-trigger
      >
        <Icon name="lucide:download" class="size-3.5" aria-hidden="true" />
        {{ t("research.shared.export") }}
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" class="w-64 p-1.5">
      <button
        type="button"
        :class="ITEM"
        :disabled="busy"
        data-export-csv
        @click="run('csv')"
      >
        <Icon name="lucide:download" class="size-3.5" aria-hidden="true" />
        {{ t("research.shared.asCsv") }}
      </button>
      <button
        type="button"
        :class="ITEM"
        :disabled="busy"
        data-export-copy
        @click="run('tsv')"
      >
        <Icon name="lucide:copy" class="size-3.5" aria-hidden="true" />
        {{ t("research.shared.copyForSheet") }}
      </button>
      <p v-if="note" class="px-2.5 py-2 text-[13px] text-fg-2">{{ note }}</p>
      <p
        v-if="message"
        role="status"
        class="px-2.5 pb-2 text-[13px]"
        :class="message.failed ? 'text-red' : 'text-fg-2'"
      >
        {{ message.text }}
      </p>
    </PopoverContent>
  </Popover>
</template>
