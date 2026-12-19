<script setup lang="ts">
import { formatCount } from "~~/shared/utils/detail-format";
import type { SearchConsoleConnection } from "~/composables/useUrlInspection";
import type { InspectionQuotaInfo } from "~~/shared/types/inspection";

/* The strip above the list: what is selected, what a check is doing. */
const props = defineProps<{
  selected: number;
  /** Pages being checked right now; 0 when none. */
  running: number;
  done: { ok: number; total: number } | null;
  max: number;
  connection: SearchConsoleConnection;
  quota: InspectionQuotaInfo | null;
  settingsPath: string;
}>();

const emit = defineEmits<{ check: []; clear: []; close: [] }>();

const { t } = useI18n();

const status = computed(() => {
  if (props.running > 0)
    return t("googleIndex.bar.running", { n: props.running }, props.running);
  if (props.done) {
    const errors = props.done.total - props.done.ok;
    return t(
      errors > 0 ? "googleIndex.bar.done" : "googleIndex.bar.doneClean",
      {
        ok: props.done.ok,
        n: props.done.total,
        errors,
      },
    );
  }
  return props.selected > 0
    ? t("googleIndex.bar.selected", { n: props.selected }, props.selected)
    : t("googleIndex.bar.none");
});

const tooMany = computed(() => props.selected > props.max);
</script>

<template>
  <div
    class="flex min-h-[58px] flex-wrap items-center gap-x-4 gap-y-2 border-b border-line-soft px-3.5 py-3"
  >
    <template v-if="connection.state === 'missing'">
      <span class="text-sm text-fg">
        {{ $t("googleIndex.notConnectedLine") }}
      </span>
      <RhButton class="ml-auto" :to="settingsPath">
        {{ $t("googleIndex.connect") }}
      </RhButton>
    </template>
    <template v-else>
      <span class="text-sm text-fg" role="status">{{ status }}</span>
      <button
        v-if="done && running === 0"
        type="button"
        class="rh-link cursor-pointer text-sm"
        @click="emit('close')"
      >
        {{ $t("googleIndex.bar.close") }}
      </button>
      <button
        v-else-if="selected > 0 && running === 0"
        type="button"
        class="rh-link cursor-pointer text-sm"
        @click="emit('clear')"
      >
        {{ $t("googleIndex.bar.clear") }}
      </button>
      <div
        class="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2"
      >
        <span v-if="tooMany" class="text-[13px] text-red" role="alert">
          {{ $t("urlInspection.maxTargets", { max }) }}
        </span>
        <span v-if="quota" class="text-[13px] text-fg-2 tabular-nums">
          {{
            $t("urlInspection.quotaLine", {
              remaining: formatCount(quota.dayRemaining),
              limit: formatCount(quota.dayLimit),
            })
          }}
        </span>
        <RhButton v-if="connection.state === 'reauth'" :to="settingsPath">
          {{ $t("googleIndex.reconnect") }}
        </RhButton>
        <RhButton
          v-else
          :disabled="selected === 0 || tooMany || running > 0"
          @click="emit('check')"
        >
          {{
            running > 0
              ? $t("googleIndex.checking")
              : done
                ? $t("googleIndex.again")
                : $t("googleIndex.checkSelected")
          }}
        </RhButton>
      </div>
    </template>
  </div>
</template>
