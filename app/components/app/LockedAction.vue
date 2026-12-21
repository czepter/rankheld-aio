<script setup lang="ts">
import { lockedReasonKey } from "~/utils/locked-reason";
import type {
  Capability,
  ProjectRole,
} from "~~/shared/utils/project-capabilities";

/*
 * Stands where a button the caller's role does not allow would be. It stays in
 * the tab order and says why it is locked, so it is `aria-disabled` and not
 * `disabled`.
 */
defineOptions({ inheritAttrs: false });

const props = defineProps<{
  capability: Capability;
  /** The label of the action it stands in for. */
  label: string;
  role: ProjectRole;
  /** Only the lock is drawn; the label still names the button. */
  iconOnly?: boolean;
}>();

const { t } = useI18n();
const reasonId = useId();
const reason = computed(() => t(lockedReasonKey(props.capability)));
</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <button
        type="button"
        aria-disabled="true"
        :aria-describedby="reasonId"
        class="inline-flex h-[34px] cursor-default items-center gap-[7px] rounded-md border border-dashed border-line px-3.5 text-sm font-medium whitespace-nowrap text-fg-3 transition-colors hover:text-fg-2"
        :class="{ 'w-[34px] justify-center px-0': iconOnly }"
        v-bind="$attrs"
      >
        <Icon name="lucide:lock" class="size-3.5 shrink-0" aria-hidden="true" />
        <span :class="{ 'sr-only': iconOnly }">{{ label }}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent class="w-64 text-[13.5px] text-fg">
      <p>{{ reason }}</p>
      <p class="mt-1 text-fg-3">
        {{ t("access.youAre", { role: t(`access.role.${role}`) }) }}
      </p>
    </PopoverContent>
  </Popover>
  <span :id="reasonId" class="sr-only">{{ reason }}</span>
</template>
