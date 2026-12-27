<script setup lang="ts">
import {
  checkGroups,
  SEVERITIES,
  SEVERITY_COLOR,
  type IssuesView,
} from "~/utils/audit-results";
import { formatCount } from "~~/shared/utils/detail-format";
import type { AuditCheckList, AuditRunDto } from "~~/shared/types/audit";

/* The problems of a run: one row per check, which opens. */
const props = defineProps<{
  projectId: string;
  run: AuditRunDto;
  checks: AuditCheckList | null;
  failed: boolean;
  view: IssuesView;
  /** A check to open on arrival. */
  openCheck: string | null;
}>();
const emit = defineEmits<{
  retry: [];
  view: [query: Record<string, string | undefined>];
}>();
/** The ticked checks, for the export. */
const selected = defineModel<string[]>("selected", { required: true });

const opened = ref(new Set<string>(props.openCheck ? [props.openCheck] : []));
const toggle = (checkId: string) => {
  const next = new Set(opened.value);
  if (!next.delete(checkId)) next.add(checkId);
  opened.value = next;
};

const groups = computed(() =>
  checkGroups(props.checks?.checks ?? [], props.view),
);

const setView = (key: string, value: string) =>
  emit("view", { [key]: value || undefined });
const { t } = useI18n();
const severityOptions = computed(() =>
  SEVERITIES.map((severity) => ({
    value: severity,
    label: t(`audit.severity.${severity}`),
  })),
);
const changeOptions = computed(() => [
  { value: "new", label: t("audit.change.new") },
  { value: "open", label: t("audit.change.open") },
]);
const order = (byClicks: boolean) =>
  emit("view", { order: byClicks ? "clicks" : undefined });

const segClass = (on: boolean) => [
  "h-7 cursor-pointer rounded-[6px] px-2.5 text-[13.5px]",
  on ? "bg-seg-on text-fg shadow-seg" : "text-fg-2 hover:text-fg",
];
</script>

<template>
  <div>
    <RhFilterBar>
      <AppFilterSelect
        :label="$t('audit.issues.severity')"
        :all-label="$t('audit.filter.all')"
        :options="severityOptions"
        :model-value="view.severity ?? ''"
        @update:model-value="setView('severity', $event)"
      />
      <AppFilterSelect
        v-if="run.summary?.comparison"
        :label="$t('audit.issues.change')"
        :all-label="$t('audit.filter.all')"
        :options="changeOptions"
        :model-value="view.change ?? ''"
        @update:model-value="setView('change', $event)"
      />
      <template #actions>
        <div
          class="inline-flex gap-0.5 rounded-md bg-raised p-0.5"
          role="group"
          :aria-label="$t('audit.issues.order')"
        >
          <button
            type="button"
            :class="segClass(!view.byClicks)"
            :aria-pressed="!view.byClicks"
            @click="order(false)"
          >
            {{ $t("audit.issues.bySeverity") }}
          </button>
          <button
            type="button"
            :class="segClass(view.byClicks)"
            :aria-pressed="view.byClicks"
            @click="order(true)"
          >
            {{ $t("audit.issues.byClicks") }}
          </button>
        </div>
      </template>
    </RhFilterBar>

    <AppDetailState
      v-if="failed"
      class="mt-5"
      kind="error"
      :message="$t('audit.issues.loadError')"
      @retry="$emit('retry')"
    />
    <AppDetailState v-else-if="!checks" class="mt-5" kind="loading" />
    <AppDetailState
      v-else-if="!groups.length"
      class="mt-5"
      kind="empty"
      :message="
        $t(
          !checks.evaluated
            ? 'audit.issues.notEvaluated'
            : view.severity || view.change
              ? 'audit.issues.noMatch'
              : 'audit.issues.none',
        )
      "
    />

    <section
      v-for="group in groups"
      v-else
      :key="group.severity ?? 'all'"
      class="mt-6"
    >
      <h2
        v-if="group.severity"
        class="mb-1.5 flex items-center gap-2.5 text-base font-medium text-fg"
      >
        <span
          class="size-2 rounded-full"
          :style="{ background: SEVERITY_COLOR[group.severity] }"
          aria-hidden="true"
        />
        {{ $t(`audit.severity.${group.severity}`) }}
        <span class="text-[13.5px] font-normal text-fg-2">
          {{
            $t("audit.issues.findings", { count: formatCount(group.findings) })
          }}
        </span>
      </h2>

      <div
        v-for="check in group.checks"
        :key="check.checkId"
        class="border-b border-line-soft"
      >
        <div class="flex items-center gap-3">
          <input
            v-model="selected"
            type="checkbox"
            class="size-4 shrink-0 cursor-pointer accent-[var(--fg)]"
            :value="check.checkId"
            :aria-label="
              $t('audit.issues.select', {
                check: $t(`audit.checks.${check.checkId}.title`),
              })
            "
          />
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-ring"
            :aria-expanded="opened.has(check.checkId)"
            @click="toggle(check.checkId)"
          >
            <Icon
              :name="
                opened.has(check.checkId)
                  ? 'lucide:chevron-down'
                  : 'lucide:chevron-right'
              "
              class="size-4 shrink-0 text-fg-3"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2 text-[15px] text-fg">
                <span
                  v-if="!group.severity"
                  class="size-2 shrink-0 rounded-full"
                  :style="{ background: SEVERITY_COLOR[check.severity] }"
                  :title="$t(`audit.severity.${check.severity}`)"
                />
                <span class="min-w-0 break-words">
                  {{ $t(`audit.checks.${check.checkId}.title`) }}
                </span>
                <span v-if="!group.severity" class="sr-only">
                  {{ $t(`audit.severity.${check.severity}`) }}
                </span>
              </span>
              <span class="mt-0.5 block text-[13.5px] text-fg-2">
                {{
                  $t("audit.issues.places", {
                    count: formatCount(check.count),
                  })
                }}
                <template v-if="check.clicks28d !== null">
                  ·
                  {{
                    $t(
                      "audit.issues.clicks",
                      { count: formatCount(check.clicks28d) },
                      check.clicks28d,
                    )
                  }}
                </template>
              </span>
            </span>
            <span class="flex flex-wrap justify-end gap-1.5">
              <RhChip v-if="check.new" tone="bad">
                {{ $t("audit.issues.added", { count: check.new }) }}
              </RhChip>
              <RhChip v-if="check.fixed" tone="ok">
                {{ $t("audit.issues.fixed", { count: check.fixed }) }}
              </RhChip>
            </span>
            <span class="min-w-10 shrink-0 text-right text-[15px] tabular-nums">
              {{ formatCount(check.count) }}
            </span>
          </button>
        </div>
        <AppAuditCheckDetail
          v-if="opened.has(check.checkId)"
          :project-id="projectId"
          :run="run"
          :check="check"
          :change="view.change"
          :by-clicks="view.byClicks"
        />
      </div>
    </section>
  </div>
</template>
