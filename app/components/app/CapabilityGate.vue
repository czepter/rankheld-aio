<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import type { Capability } from "~~/shared/utils/project-capabilities";

/*
 * Draws its content when the caller may do what it does, and a locked button
 * of the same name when not. Without a role (teams off) it is only the content.
 */
defineOptions({ inheritAttrs: false });

const props = defineProps<{
  capability: Capability;
  /** The locked button's label. */
  label: string;
  /** The property, when it is not the one of the route. */
  projectId?: string;
  iconOnly?: boolean;
}>();

const { role, can } = useProjectCapabilities(() => props.projectId);
</script>

<template>
  <slot v-if="role === null || can(capability)" />
  <slot v-else name="locked">
    <AppLockedAction
      :capability="capability"
      :label="label"
      :role="role"
      :icon-only="iconOnly"
      v-bind="$attrs"
    />
  </slot>
</template>
