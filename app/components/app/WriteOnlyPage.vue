<script setup lang="ts">
import { useProjectCapabilities } from "~/composables/useProjectCapabilities";
import { lockedReasonKey } from "~/utils/locked-reason";
import type { Capability } from "~~/shared/utils/project-capabilities";

/*
 * A page that only does something: opened by a direct link without the right to
 * do it, it says why instead of showing controls that would be refused.
 */
const props = withDefaults(defineProps<{ capability?: Capability }>(), {
  capability: "project.write",
});

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const { can } = useProjectCapabilities();
</script>

<template>
  <slot v-if="can(props.capability)" />
  <div v-else class="prototype-content" data-write-only-page>
    <RhCard>
      <p class="flex items-center gap-2 text-[15px] text-fg">
        <Icon name="lucide:lock" class="size-4 shrink-0" aria-hidden="true" />
        {{ t(lockedReasonKey(props.capability)) }}
      </p>
      <RhButton
        class="mt-4"
        :to="localePath(`/project/${String(route.params.project)}`)"
      >
        {{ t("access.toOverview") }}
      </RhButton>
    </RhCard>
  </div>
</template>
