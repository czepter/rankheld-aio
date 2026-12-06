<script setup lang="ts">
import { statusTone } from "~/utils/audit-model";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import { findingValueText } from "~~/shared/utils/audit-finding-text";

/* The measured value of one finding. Lists of URLs get a line each. */
const props = defineProps<{
  checkId: string;
  value: Record<string, unknown>;
  /** URLs of this host are shown as paths. */
  startUrl: string;
}>();

const { t } = useI18n();
const path = (url: string) => displayProjectRelativeUrl(url, props.startUrl);

type Hop = { url: string; status: number | null; anchor?: string };

const targets = computed(() =>
  props.checkId === "broken-internal-link"
    ? ((props.value.targets as Hop[] | undefined) ?? [])
    : [],
);
const rest = computed(
  () => Number(props.value.count ?? 0) - targets.value.length,
);
const others = computed(
  () => (props.value.others as string[] | undefined) ?? [],
);
const text = computed(() =>
  findingValueText(props.checkId, props.value, (key, params) =>
    t(key, params ?? {}),
  ),
);
</script>

<template>
  <ul v-if="targets.length" class="space-y-1">
    <li
      v-for="target in targets"
      :key="target.url"
      class="flex flex-wrap items-center gap-x-2"
    >
      <span class="font-mono text-[13px] break-all">
        {{ path(target.url) }}
      </span>
      <RhChip v-if="target.status !== null" :tone="statusTone(target.status)">
        {{ target.status }}
      </RhChip>
      <span v-if="target.anchor" class="text-fg-3">„{{ target.anchor }}“</span>
    </li>
    <li v-if="rest > 0" class="text-fg-3">
      {{ $t("audit.issues.moreTargets", { count: rest }) }}
    </li>
  </ul>
  <template v-else>
    <span class="break-words">{{ text }}</span>
    <ul v-if="others.length" class="mt-1 space-y-0.5 text-fg-3">
      <li
        v-for="other in others"
        :key="other"
        class="font-mono text-[12.5px] break-all"
      >
        {{ path(other) }}
      </li>
    </ul>
  </template>
</template>
