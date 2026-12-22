<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";

/* Said on every page of a property the caller can only read. */
const { t } = useI18n();
const { role, ownerName, projectName } = useProjectCapabilities();
</script>

<template>
  <Popover v-if="role === 'viewer'">
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-blue/15 px-2.5 text-[12.5px] whitespace-nowrap text-fg"
        data-read-only-chip
      >
        <Icon
          name="lucide:eye"
          class="size-3.5 text-blue-ink"
          aria-hidden="true"
        />
        {{ t("access.readOnlyChip") }}
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" class="w-72 text-[13.5px] text-fg">
      <p class="font-medium">
        {{ t("access.readOnlyTitle", { property: projectName }) }}
      </p>
      <p class="mt-1 text-fg-2">
        {{ t("access.readOnlyText", { owner: ownerName }) }}
      </p>
    </PopoverContent>
  </Popover>
</template>
