<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { lockedReasonKey } from "~/utils/locked-reason";
import type { Capability } from "~~/shared/utils/project-capabilities";

/*
 * A settings form the caller may only look at: a line saying so, and every
 * control in it disabled. Buttons that save belong in their own
 * AppCapabilityGate, so they are gone and not merely grey.
 */
const props = withDefaults(
  defineProps<{
    capability?: Capability;
    /** Spacing between the wrapped blocks, for the locked state only. */
    spacing?: string;
    /** Without the line: another block on the page already says it. */
    quiet?: boolean;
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
      v-if="!quiet"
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
    <fieldset disabled class="min-w-0 border-0 p-0" :class="spacing">
      <slot />
    </fieldset>
  </div>
</template>
