<script setup lang="ts">
import { formatTimestampDay } from "~~/shared/utils/detail-format";
import { findingValueText } from "~~/shared/utils/audit-finding-text";
import { matchWords, wordMatches } from "~~/shared/utils/target-match";
import {
  MAX_TARGET_KEYWORD_LENGTH,
  MAX_TARGET_PLACE_LENGTH,
  type PageTargetState,
} from "~~/shared/utils/page-target";
import type {
  CheckState,
  PageHistory,
  WebsiteCheckPage,
} from "~~/shared/types/check-state";

/* One page of the last audit: its keyword, every check and its headings. */
const props = defineProps<{
  projectId: string;
  pageId: string;
  url: string;
  /** URLs of this host are shown as paths. */
  baseUrl: string;
  /** `null`: the last audit did not check this page. */
  check: WebsiteCheckPage | null;
  status: "loading" | "failed" | "ready";
}>();
const emit = defineEmits<{
  /** Read the check again: it failed, or the keyword changed. */
  reload: [];
}>();

const { t } = useI18n();

const project = `/api/projects/${encodeURIComponent(props.projectId)}`;
const targetPath = `${project}/pages/${encodeURIComponent(props.pageId)}/target`;

/* ── Keyword and place ───────────────────────────────────────────────── */

const targetRequest = useAsyncData(
  `page-target:${props.projectId}:${props.pageId}`,
  () => $fetch<PageTargetState>(targetPath),
  { server: false, lazy: true },
);
const target = computed(() => targetRequest.data.value ?? null);
const keyword = ref("");
const place = ref("");
watch(
  () => target.value?.target,
  (saved) => {
    keyword.value = saved?.keyword ?? "";
    place.value = saved?.place ?? "";
  },
  { immediate: true },
);

const busy = ref(false);
const saveFailed = ref(false);
const saved = ref(false);

async function write(request: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true;
  saveFailed.value = false;
  saved.value = false;
  try {
    await request();
    await targetRequest.refresh();
    saved.value = true;
    emit("reload");
  } catch {
    saveFailed.value = true;
  } finally {
    busy.value = false;
  }
}

const put = (value: { keyword: string; place: string | null }) =>
  write(() => $fetch(targetPath, { method: "PUT", body: value }));
const save = () => {
  if (!keyword.value.trim()) return;
  return put({ keyword: keyword.value, place: place.value || null });
};
const adopt = () =>
  target.value?.suggestion &&
  put({ keyword: target.value.suggestion.keyword, place: null });
const remove = () => write(() => $fetch(targetPath, { method: "DELETE" }));

/* ── Checks ──────────────────────────────────────────────────────────── */

const historyRequest = useAsyncData(
  `page-check-history:${props.projectId}:${props.pageId}`,
  () =>
    $fetch<PageHistory>(
      `${project}/website-check/history?url=${encodeURIComponent(props.url)}`,
    ),
  { server: false, lazy: true },
);

const HISTORY_SHOWN = 5;
const historyOf = (checkId: string): CheckState[] =>
  (historyRequest.data.value?.runs ?? [])
    .slice(0, HISTORY_SHOWN)
    .flatMap((run) => {
      const state = run.states[checkId];
      return state ? [state] : [];
    })
    .reverse();

/** Shown also while green: they are what the keyword is about. */
const KEYWORD_CHECKS = [
  "target-title",
  "title-brand-only",
  "target-description",
  "target-h1",
  "target-headings",
  "target-keyword-stuffing",
  "target-shared-keyword",
];
const RANK: Record<CheckState, number> = {
  red: 0,
  yellow: 1,
  green: 2,
  unchecked: 3,
};
const isOpen = (state: CheckState) => state === "red" || state === "yellow";

const checks = computed(() => props.check?.checks ?? []);
const main = computed(() =>
  checks.value
    .filter(
      (entry) =>
        isOpen(entry.state) ||
        (entry.state === "green" && KEYWORD_CHECKS.includes(entry.checkId)),
    )
    .sort((a, b) => RANK[a.state] - RANK[b.state]),
);
const others = computed(() =>
  checks.value
    .filter((entry) => !main.value.includes(entry))
    .sort((a, b) => RANK[a.state] - RANK[b.state]),
);
const passed = computed(
  () => others.value.filter((entry) => entry.state === "green").length,
);
const showAll = ref(false);
const rows = computed(() =>
  showAll.value ? [...main.value, ...others.value] : main.value,
);

const quoted = (text: string) => t("audit.values.quoted", { text });

function valueText(entry: WebsiteCheckPage["checks"][number]): string {
  if (entry.value) {
    return findingValueText(
      entry.checkId,
      entry.value,
      (key, params, plural) =>
        plural === undefined
          ? t(key, params ?? {})
          : t(key, params ?? {}, plural),
    );
  }
  if (entry.state !== "green") return "";
  if (entry.checkId === "target-title" && props.check?.title) {
    return quoted(props.check.title);
  }
  if (entry.checkId === "target-description" && props.check?.metaDescription) {
    return quoted(props.check.metaDescription);
  }
  return "";
}

const openCheck = ref<string | null>(null);

/* ── Headings ────────────────────────────────────────────────────────── */

const WORD = /([\p{L}\p{N}]+(?:[-‐‑'’][\p{L}\p{N}]+)*)/u;

/** A heading in pieces, the words that name keyword or place marked. */
function pieces(heading: NonNullable<WebsiteCheckPage["headings"]>[number]) {
  const wanted = [
    ...(heading.namesKeyword
      ? matchWords(props.check?.target?.keyword ?? "")
      : []),
    ...(heading.namesPlace ? matchWords(props.check?.target?.place ?? "") : []),
  ];
  /* Split with one group: the words are at the odd places. */
  return heading.text.split(WORD).map((text, index) => ({
    text,
    marked:
      index % 2 === 1 &&
      matchWords(text).some((word) =>
        wanted.some((part) => wordMatches(word, part)),
      ),
  }));
}

const INDENT: Record<number, string> = { 1: "", 2: "pl-4", 3: "pl-8" };

const inputClass =
  "w-full min-w-0 rounded-md border border-line bg-card px-3 py-2 text-sm text-fg outline-none focus-visible:outline-2 focus-visible:outline-ring";
</script>

<template>
  <div class="grid gap-[22px]">
    <RhCard>
      <AppDetailState
        v-if="targetRequest.error.value"
        kind="error"
        compact
        @retry="targetRequest.refresh()"
      />
      <AppDetailState v-else-if="!target" kind="loading" compact />
      <template v-else>
        <AppCapabilityGate capability="project.write">
          <form class="flex flex-wrap items-end gap-3" @submit.prevent="save">
            <label class="grid min-w-0 flex-[2_1_240px] gap-1.5 text-sm">
              <span class="font-medium">
                {{ $t("websiteCheck.page.keyword") }}
              </span>
              <input
                v-model="keyword"
                type="text"
                :maxlength="MAX_TARGET_KEYWORD_LENGTH"
                :class="inputClass"
              />
            </label>
            <label class="grid min-w-0 flex-[1_1_160px] gap-1.5 text-sm">
              <span class="font-medium">
                {{ $t("websiteCheck.page.place") }}
              </span>
              <input
                v-model="place"
                type="text"
                :maxlength="MAX_TARGET_PLACE_LENGTH"
                :class="inputClass"
              />
            </label>
            <RhButton
              variant="secondary"
              :disabled="busy || !keyword.trim()"
              @click="save"
            >
              {{ $t("websiteCheck.page.save") }}
            </RhButton>
            <RhButton
              v-if="target.target"
              variant="secondary"
              :disabled="busy"
              @click="remove"
            >
              {{ $t("websiteCheck.page.remove") }}
            </RhButton>
          </form>
          <template #locked>
            <dl
              class="flex flex-wrap gap-x-10 gap-y-3 text-sm"
              data-target-values
            >
              <div>
                <dt class="font-medium">
                  {{ $t("websiteCheck.page.keyword") }}
                </dt>
                <dd>{{ keyword || $t("access.notSet") }}</dd>
              </div>
              <div>
                <dt class="font-medium">{{ $t("websiteCheck.page.place") }}</dt>
                <dd>{{ place || $t("access.notSet") }}</dd>
              </div>
            </dl>
          </template>
        </AppCapabilityGate>
        <div
          v-if="!target.target && target.suggestion"
          class="mt-3 flex flex-wrap items-center gap-2 text-sm"
        >
          <span class="text-fg-2">
            {{
              $t("websiteCheck.list.suggestion", {
                keyword: target.suggestion.keyword,
              })
            }}
          </span>
          <RhChip>
            {{ $t(`websiteCheck.list.source.${target.suggestion.source}`) }}
          </RhChip>
          <AppCapabilityGate capability="project.write">
            <RhButton variant="secondary" :disabled="busy" @click="adopt">
              {{ $t("websiteCheck.list.adopt") }}
            </RhButton>
          </AppCapabilityGate>
        </div>
        <p v-if="saveFailed" class="mt-3 text-sm text-red" role="alert">
          {{ $t("websiteCheck.saveError") }}
        </p>
        <p v-else-if="saved" class="mt-3 text-sm text-fg-2" role="status">
          {{ $t("websiteCheck.page.saved") }}
        </p>
      </template>
    </RhCard>

    <AppDetailState v-if="status === 'loading'" kind="loading" />
    <AppDetailState
      v-else-if="status === 'failed'"
      kind="error"
      :message="$t('websiteCheck.page.loadError')"
      @retry="emit('reload')"
    />
    <AppDetailState
      v-else-if="!check"
      kind="empty"
      :message="$t('websiteCheck.page.notChecked')"
    />
    <div
      v-else
      class="grid items-start gap-[22px] lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]"
    >
      <RhCard :title="$t('websiteCheck.page.checks')">
        <template v-if="check.startedAt" #actions>
          <span class="text-[13px] text-fg-2">
            {{
              $t("websiteCheck.page.auditOf", {
                date: formatTimestampDay(check.startedAt),
              })
            }}
          </span>
        </template>
        <ul class="mt-2">
          <li
            v-for="entry in rows"
            :key="entry.checkId"
            class="flex gap-3 border-b border-line-soft py-3 last:border-b-0"
            :data-check="entry.checkId"
          >
            <AppWebsiteCheckLight :state="entry.state" class="mt-1.5" />
            <div class="min-w-0 flex-1">
              <button
                type="button"
                class="cursor-pointer text-left text-sm font-medium text-fg hover:underline"
                @click="openCheck = entry.checkId"
              >
                {{ $t(`audit.checks.${entry.checkId}.title`) }}
              </button>
              <p
                v-if="valueText(entry)"
                class="mt-0.5 text-[13px] break-words text-fg-2"
              >
                {{ valueText(entry) }}
              </p>
              <p v-if="isOpen(entry.state)" class="mt-0.5 text-[13px] text-fg">
                {{ $t(`audit.checks.${entry.checkId}.fix`) }}
              </p>
            </div>
            <AppWebsiteCheckDots
              v-if="historyOf(entry.checkId).length"
              class="mt-1.5 shrink-0 self-start"
              :states="historyOf(entry.checkId)"
            />
          </li>
        </ul>
        <button
          v-if="others.length"
          type="button"
          class="rh-link mt-3 cursor-pointer text-[13px]"
          :aria-expanded="showAll"
          @click="showAll = !showAll"
        >
          {{ $t("websiteCheck.page.passed", passed) }}
        </button>
      </RhCard>

      <RhCard :title="$t('websiteCheck.page.headings')">
        <ul v-if="check.headings?.length" class="mt-2">
          <li
            v-for="(heading, index) in check.headings"
            :key="index"
            class="flex gap-2.5 py-1.5 text-sm"
            :class="INDENT[heading.level]"
          >
            <span class="w-6 shrink-0 font-mono text-xs leading-5 text-fg-3">
              H{{ heading.level }}
            </span>
            <span class="min-w-0 break-words">
              <template v-for="(piece, at) in pieces(heading)" :key="at">
                <mark
                  v-if="piece.marked"
                  class="rounded-[3px] bg-blue/15 px-0.5 text-blue-ink"
                  >{{ piece.text }}</mark
                >
                <template v-else>{{ piece.text }}</template>
              </template>
            </span>
          </li>
        </ul>
        <p v-else class="mt-2 text-sm text-fg-2">
          {{ $t("websiteCheck.page.noHeadings") }}
        </p>
      </RhCard>
    </div>

    <AppWebsiteCheckHistorySheet
      v-model:check-id="openCheck"
      :project-id="projectId"
      :base-url="baseUrl"
    />
  </div>
</template>
