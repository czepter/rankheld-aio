<script setup lang="ts">
import {
  DETAIL_TABLE_SCROLL_CLASS,
  formatCount,
  formatTimestampDay,
  timestampIsoDay,
} from "~~/shared/utils/detail-format";
import { projectPagePath } from "~/utils/project-page-paths";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import type { ChangeFilter } from "~/utils/audit-results";
import type {
  AuditCheckSummary,
  AuditFindingDto,
  AuditFindingList,
  AuditRunDto,
} from "~~/shared/types/audit";

/*
 * One check, opened: why it matters, how to fix it and where it was found, a
 * hundred places at a time.
 */
const props = defineProps<{
  projectId: string;
  run: AuditRunDto;
  check: AuditCheckSummary;
  change: ChangeFilter | null;
  byClicks: boolean;
}>();

const { t } = useI18n();
const localePath = useLocalePath();

const url = `/api/projects/${encodeURIComponent(props.projectId)}/audit/runs/${encodeURIComponent(props.run.cuid)}/findings/${encodeURIComponent(props.check.checkId)}`;

const findings = ref<AuditFindingDto[]>([]);
const cursor = ref<number | null>(null);
const state = ref<"loading" | "ready" | "failed">("loading");
const total = ref(0);
let generation = 0;

async function load(reset: boolean) {
  const mine = reset ? (generation += 1) : generation;
  state.value = "loading";
  const query = new URLSearchParams();
  if (props.change) query.set("change", props.change);
  if (props.byClicks) query.set("sort", "clicks");
  if (!reset && cursor.value) query.set("cursor", String(cursor.value));
  try {
    const answer = await $fetch<AuditFindingList>(`${url}?${query}`);
    // A filter changed while this was on the way.
    if (mine !== generation) return;
    findings.value = reset
      ? answer.findings
      : [...findings.value, ...answer.findings];
    cursor.value = answer.nextCursor;
    total.value = answer.total;
    state.value = "ready";
  } catch {
    if (mine === generation) state.value = "failed";
  }
}

onMounted(() => load(true));
watch(
  () => [props.change, props.byClicks],
  () => load(true),
);

const path = (value: string) =>
  displayProjectRelativeUrl(value, props.run.startUrl);
const clicks = (value: number | null) =>
  value === null ? "–" : formatCount(value);
const pageLink = (cuid: string) =>
  localePath(projectPagePath(props.projectId, { id: cuid, url: "" }));

/* ── A note about it ───────────────────────────────────────────────────── */

const NOTE_PAGES = 50;
const noting = ref(false);
const notedPages = ref<string[]>([]);
const noted = ref(false);

async function note() {
  noted.value = false;
  // The affected pages Rankheld knows, the first fifty.
  let known = findings.value;
  try {
    const answer = await $fetch<AuditFindingList>(`${url}?limit=500`);
    known = answer.findings;
  } catch {
    // The ones on screen will do.
  }
  notedPages.value = known
    .flatMap((finding) => (finding.pageUrl ? [finding.pageUrl] : []))
    .slice(0, NOTE_PAGES);
  noting.value = true;
}

const noteText = computed(() =>
  t(
    "audit.issues.noteText",
    {
      check: t(`audit.checks.${props.check.checkId}.title`),
      count: formatCount(props.check.count),
      date: formatTimestampDay(props.run.createdAt),
    },
    props.check.count,
  ),
);

const head = "py-2 pr-4 font-medium whitespace-nowrap";
const cell = "py-2.5 pr-4 align-top";
</script>

<template>
  <div class="pb-5 sm:pl-[26px]">
    <p class="mb-2 max-w-[760px] text-sm text-fg-2">
      <b class="font-medium text-fg">{{ $t("audit.issues.why") }}</b>
      {{ $t(`audit.checks.${check.checkId}.explanation`) }}
    </p>
    <p class="mb-3 max-w-[760px] text-sm text-fg-2">
      <b class="font-medium text-fg">{{ $t("audit.issues.how") }}</b>
      {{ $t(`audit.checks.${check.checkId}.fix`) }}
    </p>

    <!-- Positioned, so that the hidden column label stays inside it: an
         absolute child would otherwise widen the whole page on a phone. -->
    <div
      v-if="findings.length"
      :class="[
        DETAIL_TABLE_SCROLL_CLASS,
        'focus-visible:outline-2 focus-visible:outline-ring',
      ]"
      tabindex="0"
      role="region"
      :aria-label="$t(`audit.checks.${check.checkId}.title`)"
    >
      <table class="w-full min-w-[520px] text-sm text-fg">
        <thead>
          <tr class="border-b border-line text-left text-[13px] text-fg-2">
            <th :class="head">{{ $t("audit.pages.url") }}</th>
            <th :class="head">{{ $t("audit.issues.value") }}</th>
            <th :class="[head, 'text-right']">
              {{ $t("audit.pages.clicks") }}
            </th>
            <th :class="head">
              <span class="sr-only">{{ $t("audit.issues.change") }}</span>
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-line-soft">
          <tr v-for="finding in findings" :key="finding.url">
            <td :class="[cell, 'max-w-[340px]']">
              <NuxtLink
                v-if="finding.pageCuid"
                :to="pageLink(finding.pageCuid)"
                class="rh-link font-mono text-[13px] break-all"
              >
                {{ path(finding.url) }}
              </NuxtLink>
              <a
                v-else
                :href="finding.url"
                target="_blank"
                rel="noopener noreferrer nofollow"
                class="font-mono text-[13px] break-all hover:underline"
              >
                {{ path(finding.url) }}
              </a>
              <p v-if="finding.resolved" class="mt-1 text-[12.5px] text-green">
                {{
                  $t("audit.issues.resolved", {
                    status: finding.resolved.status,
                    date: formatTimestampDay(finding.resolved.at),
                  })
                }}
              </p>
            </td>
            <td :class="cell">
              <AppAuditFindingValue
                :check-id="check.checkId"
                :value="finding.value"
                :start-url="run.startUrl"
              />
            </td>
            <td :class="[cell, 'text-right tabular-nums']">
              {{ clicks(finding.clicks28d) }}
            </td>
            <td :class="[cell, 'pr-0 text-right']">
              <RhChip v-if="finding.change === 'new'" tone="bad">
                {{ $t("audit.issues.isNew") }}
              </RhChip>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-fg-2">
      <span v-if="state === 'loading'" role="status">
        {{ $t("list.loading") }}
      </span>
      <template v-else-if="state === 'failed'">
        <span role="alert">{{ $t("list.failed") }}</span>
        <RhButton variant="secondary" @click="load(findings.length === 0)">
          {{ $t("detail.common.retry") }}
        </RhButton>
      </template>
      <template v-else-if="cursor">
        <span>
          {{
            $t("audit.issues.shown", {
              shown: formatCount(findings.length),
              total: formatCount(total),
            })
          }}
        </span>
        <RhButton variant="secondary" @click="load(false)">
          {{ $t("audit.pages.more") }}
        </RhButton>
      </template>
    </div>

    <div class="mt-3 flex flex-wrap items-start gap-2">
      <AppCapabilityGate
        capability="project.write"
        :label="$t('audit.issues.note')"
      >
        <RhButton variant="secondary" @click="note">
          <Icon name="lucide:pencil" class="size-4" aria-hidden="true" />
          {{ $t("audit.issues.note") }}
        </RhButton>
      </AppCapabilityGate>
      <RhExportMenu
        :project-id="projectId"
        table="audit-issues"
        :filters="{ runCuid: run.cuid }"
        :selected="[check.checkId]"
        :label="$t('audit.issues.exportCheck')"
        only-selected
      />
      <span
        v-if="noted"
        class="self-center text-[13px] text-fg-2"
        role="status"
      >
        {{ $t("audit.issues.noteSaved") }}
      </span>
    </div>

    <AppNoteCreateDialog
      v-model:open="noting"
      :project-id="projectId"
      :default-date="timestampIsoDay(run.createdAt)"
      :default-pages="notedPages"
      :default-note="noteText"
      @created="noted = true"
    />
  </div>
</template>
