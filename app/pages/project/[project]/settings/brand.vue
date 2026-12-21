<script setup lang="ts">
import { useDebounceFn } from "@vueuse/core";
import { explainBrandQuery } from "~/utils/brand-rule-explain";
import { localeTag, percentSign } from "~~/shared/utils/locale-tag";
import { sectionState, type SectionState } from "~/utils/section-state";
import type {
  BrandRuleDto,
  BrandRulePreviewResponse,
  BrandRulesResponse,
} from "~~/shared/types/gsc-brand";
import {
  BRAND_RULE_EFFECTS,
  BRAND_RULE_MODES,
  MAX_BRAND_RULES,
  MAX_BRAND_TERM_LENGTH,
} from "~~/shared/utils/brand-match";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "brandRules.title",
});

const route = useRoute();
const { t, locale } = useI18n();
const stateText = (value: Exclude<SectionState, "ready">) =>
  t(value === "failed" ? "list.failed" : "list.loading");
const { $toast } = useNuxtApp();
const projectId = route.params.project as string;
const api = `/api/projects/${encodeURIComponent(projectId)}/brand-rules`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

useHead({ title: () => t("brandRules.title") });

const { data: saved, status } = await useAsyncData(
  `brand-rules:${projectId}`,
  () => $fetch<BrandRulesResponse>(api, { headers }),
  { default: () => null },
);
const state = computed(() => sectionState(status.value, saved.value));
const terms = computed(() => saved.value?.terms ?? []);

/* ── The draft list ──────────────────────────────────────────────────── */

type Draft = BrandRuleDto & { id: number };

let nextId = 0;
const toDrafts = (rules: readonly BrandRuleDto[]): Draft[] =>
  rules.map(({ effect, mode, term }) => ({
    id: ++nextId,
    effect,
    mode,
    term,
  }));
const plain = (rows: readonly Draft[]): BrandRuleDto[] =>
  rows.map(({ effect, mode, term }) => ({ effect, mode, term }));
/* A row without a term is not a rule yet. */
const filled = (rows: readonly Draft[]) =>
  rows.filter((row) => row.term.trim() !== "");

const drafts = ref<Draft[]>(toDrafts(saved.value?.rules ?? []));

const dirty = computed(
  () =>
    JSON.stringify(plain(drafts.value)) !==
    JSON.stringify(saved.value?.rules ?? []),
);
const full = computed(() => drafts.value.length >= MAX_BRAND_RULES);
const nothingYet = computed(
  () =>
    !terms.value.length && !drafts.value.length && !saved.value?.rules.length,
);

const list = ref<HTMLElement | null>(null);
async function addRule() {
  if (full.value) return;
  drafts.value.push({
    id: ++nextId,
    effect: "brand",
    mode: "contains",
    term: "",
  });
  await nextTick();
  const inputs = list.value?.querySelectorAll<HTMLInputElement>("input");
  inputs?.[inputs.length - 1]?.focus();
}
const removeRule = (id: number) => {
  drafts.value = drafts.value.filter((row) => row.id !== id);
};

/* ── What the draft would match ──────────────────────────────────────── */

const sent = ref<Draft[]>(filled(drafts.value).map((row) => ({ ...row })));
const resend = useDebounceFn(() => {
  sent.value = filled(drafts.value).map((row) => ({ ...row }));
}, 400);
watch(drafts, () => void resend(), { deep: true });

const { data: preview, status: previewStatus } = await useAsyncData(
  `brand-rules-preview:${projectId}`,
  async () => {
    const rows = sent.value;
    const response = await $fetch<BrandRulePreviewResponse>(`${api}/preview`, {
      method: "POST",
      body: { rules: plain(rows) },
      headers,
    });
    /* The counts come back in request order. */
    return {
      ...response,
      matchesById: Object.fromEntries(
        rows.map((row, index) => [row.id, response.ruleMatches[index]]),
      ) as Record<number, number | undefined>,
    };
  },
  { default: () => null, watch: [sent] },
);
/* The next answer replaces the shown one in place: "Lädt …" is for the first. */
const previewState = computed(() =>
  sectionState(
    previewStatus.value === "pending" && preview.value
      ? "success"
      : previewStatus.value,
    preview.value,
  ),
);

const matches = (id: number) => {
  const found = preview.value?.matchesById[id];
  return found === undefined ? "" : t("brandRules.hits", { n: found }, found);
};

const SHORT_LIST = 8;
const showAll = ref(false);

const reason = (query: string) => {
  const { brand } = explainBrandQuery(query, terms.value, drafts.value);
  if (!brand) return "";
  return brand.kind === "rule"
    ? t("brandRules.reason.rule", { number: brand.number })
    : t(`brandRules.reason.${brand.kind}`, { term: brand.term });
};
const rows = computed(() =>
  (preview.value?.queries ?? [])
    .slice(0, showAll.value ? undefined : SHORT_LIST)
    .map((row) => ({
      query: row.query,
      clicks: row.clicks.toLocaleString(localeTag(locale.value)),
      reason: reason(row.query),
    })),
);
const matched = computed(() =>
  (preview.value?.matchedQueries ?? 0).toLocaleString(localeTag(locale.value)),
);
const share = computed(() => {
  const value = preview.value?.matchedShare;
  return value === null || value === undefined
    ? "—"
    : `${Math.round(value * 100)}${percentSign(locale.value)}`;
});

/* ── One query, checked against the draft ────────────────────────────── */

const probe = ref("");
const verdict = computed(() => {
  const query = probe.value.trim();
  if (!query) return null;
  const { segment, brand, exception } = explainBrandQuery(
    query,
    terms.value,
    drafts.value,
  );
  const head = t(`brandRules.check.${segment}`);
  if (exception) {
    const rule = { number: exception.number, term: exception.term };
    if (!brand) {
      return { head, text: t("brandRules.check.exceptionOnly", rule) };
    }
    const against =
      brand.kind === "rule"
        ? t("brandRules.check.againstRule", {
            number: brand.number,
            term: brand.term,
          })
        : t(`brandRules.check.against.${brand.kind}`, { term: brand.term });
    return {
      head,
      text: t("brandRules.check.wins", { ...rule, against }),
    };
  }
  if (!brand) return { head, text: t("brandRules.check.nothing") };
  return {
    head,
    text:
      brand.kind === "rule"
        ? t("brandRules.check.rulePasses", {
            number: brand.number,
            term: brand.term,
          })
        : t(`brandRules.check.passes.${brand.kind}`, { term: brand.term }),
  };
});

/* ── Saving ──────────────────────────────────────────────────────────── */

const saving = ref(false);

async function save() {
  saving.value = true;
  try {
    const response = await $fetch<BrandRulesResponse>(api, {
      method: "PUT",
      body: { rules: plain(filled(drafts.value)) },
    });
    saved.value = response;
    drafts.value = toDrafts(response.rules);
    $toast.success(t("brandRules.saved"));
  } catch {
    $toast.error(t("brandRules.saveFailed"));
  } finally {
    saving.value = false;
  }
}
const discard = () => {
  drafts.value = toDrafts(saved.value?.rules ?? []);
};

const triggerClass =
  "h-8 w-full border-0 bg-raised text-[13.5px] text-fg shadow-none dark:bg-raised dark:hover:bg-raised data-[size=default]:h-8";
</script>

<template>
  <div class="space-y-5">
    <h2 class="font-serif text-[23px] leading-tight font-normal text-fg">
      {{ $t("brandRules.title") }}
    </h2>

    <RhCard v-if="state !== 'ready'" class="text-sm text-fg-2">
      {{ stateText(state) }}
    </RhCard>

    <RhCard v-else-if="nothingYet">
      <p class="text-[15px] font-medium text-fg">
        {{ $t("brandRules.emptyTitle") }}
      </p>
      <AppCapabilityGate
        capability="project.write"
        :label="$t('brandRules.emptyAction')"
        class="mt-4"
      >
        <RhButton class="mt-4" @click="addRule">
          {{ $t("brandRules.emptyAction") }}
        </RhButton>
      </AppCapabilityGate>
    </RhCard>

    <template v-else>
      <RhCard v-if="terms.length" :title="$t('brandRules.names')">
        <dl class="mt-3 text-sm">
          <div class="flex justify-between gap-4 py-2.5">
            <dt class="text-fg-2">{{ $t("brandRules.name") }}</dt>
            <dd class="text-right text-fg">{{ terms[0] }}</dd>
          </div>
          <div
            v-if="terms.length > 1"
            class="flex justify-between gap-4 border-t border-line-soft py-2.5"
          >
            <dt class="text-fg-2">{{ $t("brandRules.variants") }}</dt>
            <dd class="flex flex-wrap justify-end gap-2">
              <span
                v-for="term in terms.slice(1)"
                :key="term"
                class="rounded-full bg-raised px-2.5 text-[12.5px] leading-6 text-fg-2"
                >{{ term }}</span
              >
            </dd>
          </div>
        </dl>
      </RhCard>

      <RhCard
        :title="$t('brandRules.rules')"
        :subtitle="$t('brandRules.precedence')"
      >
        <template #actions>
          <span class="text-[13.5px] text-fg-3 tabular-nums">
            {{
              $t("brandRules.count", {
                count: drafts.length,
                max: MAX_BRAND_RULES,
              })
            }}
          </span>
        </template>

        <AppReadOnlyFields capability="project.write">
          <div ref="list" class="mt-4">
            <template v-if="drafts.length">
              <div
                class="hidden grid-cols-[150px_150px_minmax(0,1fr)_120px_32px] gap-2.5 border-b border-line pb-2 text-[13px] text-fg-2 md:grid"
                aria-hidden="true"
              >
                <span>{{ $t("brandRules.effect") }}</span>
                <span>{{ $t("brandRules.mode") }}</span>
                <span>{{ $t("brandRules.term") }}</span>
                <span class="text-right">{{ $t("brandRules.matches") }}</span>
                <span />
              </div>
              <ul>
                <li
                  v-for="(row, index) in drafts"
                  :key="row.id"
                  class="grid grid-cols-2 items-center gap-2.5 py-2 md:grid-cols-[150px_150px_minmax(0,1fr)_120px_32px]"
                >
                  <Select v-model="row.effect">
                    <SelectTrigger
                      :class="triggerClass"
                      :aria-label="`${$t('brandRules.effect')} ${index + 1}`"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem
                        v-for="effect in BRAND_RULE_EFFECTS"
                        :key="effect"
                        :value="effect"
                      >
                        {{ $t(`brandRules.effects.${effect}`) }}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Select v-model="row.mode">
                    <SelectTrigger
                      :class="triggerClass"
                      :aria-label="`${$t('brandRules.mode')} ${index + 1}`"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem
                        v-for="mode in BRAND_RULE_MODES"
                        :key="mode"
                        :value="mode"
                      >
                        {{ $t(`brandRules.modes.${mode}`) }}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <input
                    v-model="row.term"
                    type="text"
                    :maxlength="MAX_BRAND_TERM_LENGTH"
                    :aria-label="`${$t('brandRules.term')} ${index + 1}`"
                    class="col-span-2 h-8 w-full min-w-0 rounded-md border border-line bg-field px-3 text-[13.5px] text-fg focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-ring/50 md:col-span-1"
                  />
                  <span class="text-[13.5px] text-fg-3 md:text-right">{{
                    matches(row.id)
                  }}</span>
                  <button
                    type="button"
                    class="inline-flex size-8 cursor-pointer items-center justify-center justify-self-end rounded-md text-fg-3 hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-ring"
                    :aria-label="$t('brandRules.remove', { number: index + 1 })"
                    @click="removeRule(row.id)"
                  >
                    <Icon
                      name="lucide:trash-2"
                      class="size-4"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              </ul>
            </template>
            <AppCapabilityGate capability="project.write">
              <RhButton
                variant="secondary"
                class="mt-2"
                :disabled="full"
                @click="addRule"
              >
                {{ $t("brandRules.add") }}
              </RhButton>
            </AppCapabilityGate>
          </div>
        </AppReadOnlyFields>

        <h4 class="mt-7 text-[15px] font-medium text-fg">
          {{ $t("brandRules.check.title") }}
        </h4>
        <div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <RhSearchField
            v-model="probe"
            class="sm:!w-[310px]"
            :label="$t('brandRules.check.field')"
          />
          <p
            class="flex min-w-0 flex-1 basis-60 items-start gap-2.5 text-[13.5px] text-fg-2"
            role="status"
          >
            <template v-if="verdict">
              <Icon
                name="lucide:check"
                class="mt-0.5 size-3.5 shrink-0 text-fg-3"
                aria-hidden="true"
              />
              <span
                ><strong class="font-medium text-fg">{{ verdict.head }}</strong>
                {{ verdict.text }}</span
              >
            </template>
          </p>
        </div>

        <div class="mt-7 border-t border-line pt-5">
          <h4 class="text-[15px] font-medium text-fg">
            {{ $t("brandRules.preview") }}
          </h4>
          <p v-if="previewState !== 'ready'" class="mt-3 text-sm text-fg-2">
            {{ stateText(previewState) }}
          </p>
          <template v-else>
            <dl class="mt-4 flex flex-wrap gap-x-10 gap-y-3">
              <div class="flex flex-col-reverse">
                <dt class="text-[13.5px] text-fg-2">
                  {{ $t("brandRules.matched") }}
                </dt>
                <dd class="text-[23px] text-fg tabular-nums">{{ matched }}</dd>
              </div>
              <div class="flex flex-col-reverse">
                <dt class="text-[13.5px] text-fg-2">
                  {{ $t("brandRules.share") }}
                </dt>
                <dd class="text-[23px] text-fg tabular-nums">{{ share }}</dd>
              </div>
            </dl>
            <div
              v-if="rows.length"
              class="mt-4 overflow-x-auto"
              role="region"
              :aria-label="$t('brandRules.preview')"
              tabindex="0"
            >
              <table class="rh-table">
                <thead>
                  <tr>
                    <th>{{ $t("brandRules.query") }}</th>
                    <th class="text-right">{{ $t("brandRules.clicks") }}</th>
                    <th>{{ $t("brandRules.why") }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in rows" :key="row.query">
                    <td>{{ row.query }}</td>
                    <td class="text-right">{{ row.clicks }}</td>
                    <td class="text-fg-2">{{ row.reason }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div
              v-if="rows.length"
              class="mt-3 flex flex-wrap justify-between gap-2 text-[13.5px] text-fg-2"
            >
              <span>{{
                $t("brandRules.shown", {
                  shown: rows.length,
                  total: preview!.queries.length,
                })
              }}</span>
              <button
                v-if="rows.length < preview!.queries.length"
                type="button"
                class="rh-link cursor-pointer"
                @click="showAll = true"
              >
                {{
                  $t("brandRules.showAll", { total: preview!.queries.length })
                }}
              </button>
            </div>
          </template>
        </div>

        <AppCapabilityGate capability="project.write">
          <div class="mt-6 flex flex-wrap gap-2.5 border-t border-line pt-5">
            <RhButton :disabled="!dirty || saving" @click="save">
              {{ $t("brandRules.save") }}
            </RhButton>
            <RhButton
              variant="secondary"
              :disabled="!dirty || saving"
              @click="discard"
            >
              {{ $t("brandRules.discard") }}
            </RhButton>
          </div>
        </AppCapabilityGate>
      </RhCard>
    </template>
  </div>
</template>
