<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import type { Capability } from "~~/shared/utils/project-capabilities";

/*
 * Draws its content when the caller may do what it does. When not: with a
 * `label`, a locked button of that name (a page's main actions); without one,
 * nothing (row menus, inline controls). `#locked` replaces either.
 * Without a role (teams off) it is only the content.
 */
defineOptions({ inheritAttrs: false });

const props = defineProps<{
  capability: Capability;
  /** The locked button's label. Without one nothing is drawn. */
  label?: string;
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
      v-if="label"
      :capability="capability"
      :label="label"
      :role="role"
      :icon-only="iconOnly"
      v-bind="$attrs"
    />
  </slot>
</template>
