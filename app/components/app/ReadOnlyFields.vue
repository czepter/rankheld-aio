<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { lockedReasonKey } from "~/utils/locked-reason";
import type { Capability } from "~~/shared/utils/project-capabilities";

/*
 * A settings form the caller may only look at: a line saying so, and every
 * control in it disabled. The values are for reading, so they are not dimmed
 * like other disabled controls. Buttons that save, and empty fields that only
 * add something, belong in their own AppCapabilityGate, so they are gone.
 */
const props = withDefaults(
  defineProps<{
    capability?: Capability;
    /** Spacing between the wrapped blocks, for the locked state only. */
    spacing?: string;
  }>(),
  { capability: "project.write", spacing: undefined },
);

const { t } = useI18n();
const { can } = useProjectCapabilities();
</script>

<template>
  <slot v-if="can(props.capability)" />
  <div v-else data-read-only-fields>
    <p
      class="mb-4 flex items-start gap-2 rounded-md bg-raised px-3.5 py-3 text-[13.5px] text-fg-2"
    >
      <Icon
        name="lucide:lock"
        class="mt-0.5 size-4 shrink-0"
        aria-hidden="true"
      />
      <span>
        {{ t("access.viewOnly") }} {{ t(lockedReasonKey(props.capability)) }}
      </span>
    </p>
    <fieldset
      disabled
      class="min-w-0 border-0 p-0 [&_:disabled]:cursor-default [&_:disabled]:opacity-100! [&_label]:opacity-100!"
      :class="spacing"
    >
      <slot />
    </fieldset>
  </div>
</template>
