<script setup lang="ts">
import { statusTone } from "~/utils/audit-model";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import { findingValueText } from "~~/shared/utils/audit-finding-text";
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "~~/shared/utils/audit-limits";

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
  findingValueText(props.checkId, props.value, (key, params, plural) =>
    plural === undefined ? t(key, params ?? {}) : t(key, params ?? {}, plural),
  ),
);

/** What a search result keeps of a too long title or description, and what it cuts. */
const cut = computed(() => {
  const source =
    props.checkId === "title-too-long"
      ? { text: props.value.title, max: TITLE_MAX_LENGTH }
      : props.checkId === "meta-description-too-long"
        ? { text: props.value.description, max: DESCRIPTION_MAX_LENGTH }
        : null;
  if (!source || typeof source.text !== "string") return null;
  const chars = [...source.text];
  if (chars.length <= source.max) return null;
  return {
    kept: chars.slice(0, source.max).join(""),
    lost: chars.slice(source.max).join(""),
    length: chars.length,
    over: chars.length - source.max,
  };
});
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
      <span v-if="target.anchor" class="text-fg-2">„{{ target.anchor }}“</span>
    </li>
    <li v-if="rest > 0" class="text-fg-2">
      {{ $t("audit.issues.moreTargets", { count: rest }) }}
    </li>
  </ul>
  <template v-else-if="cut">
    <p class="break-words">
      „{{ cut.kept }}<span class="text-fg-2 line-through">{{ cut.lost }}</span
      >“
    </p>
    <p class="mt-1 text-fg-2">
      {{
        $t(
          "audit.values.overLimit",
          { length: cut.length, over: cut.over },
          cut.over,
        )
      }}
    </p>
  </template>
  <template v-else>
    <span class="break-words">{{ text }}</span>
    <ul v-if="others.length" class="mt-1 space-y-0.5 text-fg-2">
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
