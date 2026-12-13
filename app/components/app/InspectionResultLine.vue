<script setup lang="ts">
import { coverageKey, INSPECTION_PROBLEMS } from "~/utils/google-index";

const props = defineProps<{
  line: InspectionLine;
  /** The connected property, named when a page is outside of it. */
  property: string;
  settingsPath: string;
}>();

const emit = defineEmits<{ retry: [] }>();

const { t } = useI18n();

const problem = computed(() =>
  props.line.kind === "problem"
    ? { key: props.line.problem, ...INSPECTION_PROBLEMS[props.line.problem] }
    : null,
);

const problemText = computed(() => {
  switch (problem.value?.key) {
    case "timeout":
      return t("googleIndex.errors.timeout");
    case "permission":
      return t("googleIndex.errors.permission");
    case "rejected":
      return t("googleIndex.errors.rejected");
    case "outside":
      return t("googleIndex.errors.outsideRow", { property: props.property });
    case "unknownPage":
      return t("urlInspection.unknownPage");
    case "day":
      return t("urlInspection.quotaDay");
    case "minute":
      return t("googleIndex.errors.minuteRow");
    case "reauth":
      return t("googleIndex.errors.reauth");
    default:
      return "";
  }
});

const answer = computed(() => {
  const line = props.line;
  if (line.kind !== "answer") return null;
  const key = line.coverageState ? coverageKey(line.coverageState) : null;
  return {
    verdict: line.verdict,
    coverage: key
      ? t(`googleIndex.coverage.${key}`)
      : (line.coverageState ?? ""),
    note: !line.previousDate
      ? t("googleIndex.note.new")
      : line.changed
        ? t("googleIndex.note.changed")
        : t("googleIndex.note.unchanged", { date: line.previousDate }),
  };
});
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13.5px]">
    <span v-if="line.kind === 'loading'" class="text-fg-2" role="status">
      {{ $t("googleIndex.checking") }}
    </span>
    <template v-else-if="answer">
      <AppGoogleStatusChip :verdict="answer.verdict" />
      <span class="text-fg">{{ answer.coverage }}</span>
      <span class="text-fg-2">· {{ answer.note }}</span>
    </template>
    <template v-else-if="problem">
      <RhChip :tone="problem.tone">
        {{ $t(`googleIndex.chips.${problem.chip}`) }}
      </RhChip>
      <span class="text-fg">{{ problemText }}</span>
      <button
        v-if="problem.retry"
        type="button"
        class="rh-link cursor-pointer"
        @click="emit('retry')"
      >
        {{ $t("googleIndex.retry") }}
      </button>
      <NuxtLink
        v-if="problem.key === 'reauth'"
        :to="settingsPath"
        class="rh-link"
      >
        {{ $t("googleIndex.reconnect") }}
      </NuxtLink>
    </template>
  </div>
</template>
