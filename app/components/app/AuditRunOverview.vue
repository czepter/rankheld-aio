<script setup lang="ts">
import { durationText, runChip } from "~/utils/audit-model";
import {
  fixFirst,
  runKpis,
  SEVERITIES,
  SEVERITY_COLOR,
} from "~/utils/audit-results";
import { formatCount, formatDateTime } from "~~/shared/utils/detail-format";
import type { AuditCheckList, AuditRunDto } from "~~/shared/types/audit";

/* The run at a glance: its numbers, what to fix first and how it went. */
const props = defineProps<{
  projectId: string;
  run: AuditRunDto;
  /** Null while loading or when the checks could not be read. */
  checks: AuditCheckList | null;
  failed: boolean;
}>();
defineEmits<{ retry: [] }>();

const { t } = useI18n();
const router = useRouter();
const NuxtLink = resolveComponent("NuxtLink");

const kpis = computed(() => runKpis(t, props.run));
const isSeverity = (key: string) => (SEVERITIES as string[]).includes(key);
const color = (key: string) =>
  SEVERITY_COLOR[key as keyof typeof SEVERITY_COLOR];

const first = computed(() => fixFirst(props.checks?.checks ?? []));

const facts = computed(() => {
  const run = props.run;
  const fact = (key: string, value: string) => ({
    key,
    label: t(`audit.run.facts.${key}`),
    value,
  });
  const depth = run.summary?.maxClickDepth;
  return [
    fact("result", t(runChip(run).key)),
    fact(
      "duration",
      run.summary ? durationText(t, run.summary.durationMs) : "—",
    ),
    fact("trigger", t(`audit.trigger.${run.trigger}`)),
    fact("started", formatDateTime(run.createdAt)),
    fact(
      "maxPages",
      t(
        "audit.run.facts.pages",
        { count: formatCount(run.options.maxPages) },
        run.options.maxPages,
      ),
    ),
    fact(
      "render",
      run.options.renderJavascript
        ? t(
            "audit.run.facts.renderedPages",
            { count: formatCount(run.renderedPages) },
            run.renderedPages,
          )
        : t("audit.run.facts.off"),
    ),
    fact("depth", typeof depth === "number" ? formatCount(depth) : "—"),
    fact("robots", formatCount(run.urlsSkippedRobots)),
    fact("excluded", formatCount(run.urlsSkippedExcluded)),
    ...(run.options.excludePaths.length
      ? [fact("excludePaths", run.options.excludePaths.join(", "))]
      : []),
  ];
});

const responses = computed(() =>
  ["2xx", "3xx", "4xx", "5xx"].map((key) => ({
    key,
    label: key,
    value: formatCount(props.run.summary?.byStatusClass[key] ?? 0),
  })),
);

const issues = (query: Record<string, string>) => ({
  query: { tab: "issues", ...query },
});
const checkPath = (checkId: string) =>
  router.resolve(issues({ check: checkId })).fullPath;
</script>

<template>
  <div>
    <!-- A blocked run has advice, above, and no numbers worth reading. -->
    <RhKpiStrip v-if="run.status !== 'blocked'">
      <RhKpi
        v-for="kpi in kpis"
        :key="kpi.key"
        class="relative"
        :label="kpi.label"
        :value="kpi.value"
        :unit="kpi.unit"
        :change="kpi.change"
        :tone="kpi.tone"
        :note="kpi.note"
      >
        <!-- Covers the cell: the whole number leads to its problems. -->
        <NuxtLink
          v-if="isSeverity(kpi.key) && !run.prunedAt"
          class="absolute inset-0 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
          :to="issues({ severity: kpi.key })"
          :aria-label="`${kpi.label}: ${kpi.value}`"
        />
      </RhKpi>
    </RhKpiStrip>

    <div class="mt-[26px] grid gap-[26px] lg:grid-cols-[minmax(0,1fr)_300px]">
      <div class="min-w-0">
        <RhRowList
          v-if="!run.prunedAt"
          :title="$t('audit.fixFirst.title')"
          :subtitle="$t('audit.fixFirst.subtitle')"
        >
          <template #actions>
            <NuxtLink :to="issues({})" class="rh-link text-[14.5px]">
              {{ $t("audit.fixFirst.all") }}
            </NuxtLink>
          </template>
          <p v-if="failed" class="py-3.5 text-sm text-fg-2" role="alert">
            {{ $t("list.failed") }}
            <button type="button" class="rh-link" @click="$emit('retry')">
              {{ $t("detail.common.retry") }}
            </button>
          </p>
          <p v-else-if="!checks" class="py-3.5 text-sm text-fg-2" role="status">
            {{ $t("list.loading") }}
          </p>
          <p v-else-if="!checks.evaluated" class="py-3.5 text-sm text-fg-2">
            {{ $t("audit.issues.notEvaluated") }}
          </p>
          <p v-else-if="!first.length" class="py-3.5 text-sm text-fg-2">
            {{ $t("audit.issues.none") }}
          </p>
          <template v-else>
            <RhRow
              v-for="check in first"
              :key="check.checkId"
              :to="checkPath(check.checkId)"
              :primary="$t(`audit.checks.${check.checkId}.title`)"
              :secondary="
                $t('audit.issues.places', { count: formatCount(check.count) })
              "
              :value="formatCount(check.count)"
              wrap
            >
              <template #chip>
                <span class="flex items-center gap-1.5 text-[12.5px] text-fg-2">
                  <span
                    class="size-2 rounded-full"
                    :style="{ background: color(check.severity) }"
                    aria-hidden="true"
                  />
                  {{ $t(`audit.severity.${check.severity}`) }}
                </span>
              </template>
            </RhRow>
          </template>
        </RhRowList>
        <p
          v-if="run.options.lighthouse === 'off'"
          class="mt-3 text-[13px] text-fg-2"
        >
          {{ $t("audit.run.lighthouseOff") }}
        </p>
      </div>

      <aside class="min-w-0 space-y-[26px]">
        <section>
          <h2 class="text-[17px] font-medium text-fg">
            {{ $t("audit.run.facts.title") }}
          </h2>
          <RhFacts :items="facts" />
        </section>
        <section v-if="run.summary">
          <h2 class="text-[17px] font-medium text-fg">
            {{ $t("audit.run.responses") }}
          </h2>
          <RhFacts :items="responses" />
        </section>
      </aside>
    </div>
  </div>
</template>
