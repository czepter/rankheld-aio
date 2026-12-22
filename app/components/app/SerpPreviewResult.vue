<script setup lang="ts">
/*
 * What a preview shows, in the panel over research and on its own page:
 * waiting, no result, or the result page with features and similar sites.
 */
import { computed, ref, watch } from "vue";

import { decodeDomain } from "~/utils/punycode";
import { formatStamp } from "~/utils/research-keywords";
import { serpFeatureLabel } from "~/utils/serp-feature-labels";
import type { SerpPreviewDto } from "~~/shared/types/serp-preview";

const props = defineProps<{
  projectId: string;
  preview: SerpPreviewDto;
  /** Asking for the pending preview gave up. */
  pollFailed?: boolean;
}>();
defineEmits<{ refresh: []; poll: [] }>();

const { t, locale } = useI18n();

const added = ref<string[]>([]);
const addFailed = ref<string | null>(null);
watch(
  () => props.preview.cuid,
  () => {
    addFailed.value = null;
  },
);

async function addCompetitor(domain: string) {
  addFailed.value = null;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/competitors`,
      { method: "POST", body: { domain } },
    );
  } catch (error) {
    /* 409: the domain is a competitor already, which is what was asked. */
    if ((error as { statusCode?: number }).statusCode !== 409) {
      addFailed.value = domain;
      return;
    }
  }
  added.value = [...added.value, domain];
}

const rank = computed(() =>
  props.preview.ownRank === null
    ? t("research.serpPreview.notInTop", { depth: props.preview.depth })
    : t("research.serpPreview.ownRank", { rank: props.preview.ownRank }),
);

const similar = computed(() => [
  ...new Set(
    props.preview.featureItems
      .filter((item) => item.type === "compare_sites")
      .flatMap((item) => {
        const name = item.domain ?? item.title;
        return name ? [decodeDomain(name)] : [];
      }),
  ),
]);

const stamp = computed(() =>
  formatStamp(
    props.preview.completedAt ?? props.preview.createdAt,
    locale.value,
  ),
);
const failedText = computed(() =>
  props.preview.failureReason === "no_reads"
    ? t("research.serpPreview.noResult")
    : t("research.serpPreview.notStarted"),
);
</script>

<template>
  <div class="flex min-w-0 flex-col gap-4" data-preview-result>
    <div
      v-if="pollFailed"
      class="flex flex-col items-start gap-3 rounded-md bg-red-bg px-4 py-3.5"
      role="alert"
      data-poll-failed
    >
      <p class="text-[13.5px] text-fg">
        {{ $t("research.serpPreview.pollFailed") }}
      </p>
      <RhButton variant="secondary" @click="$emit('poll')">
        {{ $t("cost.confirm.retry") }}
      </RhButton>
    </div>

    <div
      v-if="
        preview.state === 'pending' && preview.rows.length === 0 && !pollFailed
      "
      class="flex flex-col gap-3 py-6"
      role="status"
    >
      <p class="flex items-center gap-2 font-medium text-fg">
        <Icon
          name="lucide:loader-circle"
          class="size-4 animate-spin"
          aria-hidden="true"
        />
        {{ $t("research.serpPreview.loadingTitle") }}
      </p>
      <p class="text-[13.5px] text-fg-2">
        {{ $t("research.serpPreview.loadingText") }}
      </p>
    </div>

    <div
      v-else-if="preview.state === 'failed'"
      class="flex flex-col items-start gap-3 rounded-md bg-red-bg px-4 py-3.5"
      role="alert"
    >
      <p class="text-[13.5px] text-fg">{{ failedText }}</p>
      <AppCapabilityGate
        capability="project.spend"
        :project-id="projectId"
        :label="$t('research.serpPreview.renew')"
        ><RhButton variant="secondary" @click="$emit('refresh')">
          {{ $t("research.serpPreview.renew") }}
        </RhButton></AppCapabilityGate
      >
    </div>

    <template v-else-if="preview.state !== 'pending' || preview.rows.length">
      <div
        v-if="preview.expired"
        class="flex flex-wrap items-center justify-between gap-3 rounded-md bg-card-2 px-4 py-3"
      >
        <p class="font-medium text-fg">
          {{ $t("research.serpPreview.from", { date: stamp }) }}
        </p>
        <AppCapabilityGate
          capability="project.spend"
          :project-id="projectId"
          :label="$t('research.serpPreview.renew')"
          ><RhButton variant="secondary" @click="$emit('refresh')">
            {{ $t("research.serpPreview.renew") }}
          </RhButton></AppCapabilityGate
        >
      </div>

      <p class="font-medium text-fg">{{ rank }}</p>

      <ol class="flex flex-col">
        <li
          v-for="row in preview.rows"
          :key="row.domain"
          class="flex gap-3 border-b border-line-soft px-2 py-2.5 last:border-b-0"
          :class="row.isOwn ? 'rounded-md bg-blue/10' : ''"
          :data-own="row.isOwn || undefined"
        >
          <span class="w-6 shrink-0 text-right text-[13.5px] text-fg-3">{{
            row.rank
          }}</span>
          <span class="min-w-0 flex-1">
            <span
              class="block truncate text-[14px] text-fg"
              :title="row.title"
              >{{ row.title || decodeDomain(row.domain) }}</span
            >
            <span
              class="block truncate font-mono text-xs text-fg-3"
              :title="decodeDomain(row.url)"
              >{{ decodeDomain(row.url) }}</span
            >
            <AppCapabilityGate
              capability="project.write"
              :project-id="projectId"
            >
              <span
                v-if="
                  !row.isOwn &&
                  !row.isCompetitor &&
                  !row.isAggregatorDomain &&
                  !added.includes(row.domain)
                "
                class="block"
              >
                <button
                  type="button"
                  class="mt-1 cursor-pointer text-[12.5px] text-blue-ink underline underline-offset-2"
                  :aria-label="`${$t('research.serpPreview.addCompetitor')}: ${decodeDomain(row.domain)}`"
                  @click="addCompetitor(row.domain)"
                >
                  {{ $t("research.serpPreview.addCompetitor") }}
                </button>
                <span
                  v-if="addFailed === row.domain"
                  role="alert"
                  class="ml-2 text-[12.5px] text-red"
                  >{{ $t("research.serpPreview.addFailed") }}</span
                >
              </span>
            </AppCapabilityGate>
          </span>
          <span class="flex shrink-0 flex-col items-end gap-1">
            <RhChip v-if="row.isOwn" tone="blue">{{
              $t("research.serpPreview.ownDomain")
            }}</RhChip>
            <RhChip v-if="row.isCompetitor" class="max-w-[160px]">
              <span class="truncate">{{
                row.competitorLabel || decodeDomain(row.domain)
              }}</span>
            </RhChip>
            <RhChip v-else-if="added.includes(row.domain)">{{
              $t("research.serpPreview.competitor")
            }}</RhChip>
            <RhChip v-if="row.isAggregatorDomain">{{
              $t("research.serpPreview.directory")
            }}</RhChip>
          </span>
        </li>
      </ol>

      <div v-if="preview.features.length">
        <p class="mb-1.5 text-[13px] font-medium text-fg-2">
          {{ $t("research.serpPreview.features") }}
        </p>
        <ul class="flex flex-wrap gap-1.5">
          <li v-for="feature in preview.features" :key="feature">
            <RhChip>{{ serpFeatureLabel(t, feature) }}</RhChip>
          </li>
        </ul>
      </div>

      <div v-if="similar.length">
        <p class="mb-1.5 text-[13px] font-medium text-fg-2">
          {{ $t("research.serpPreview.similar") }}
        </p>
        <ul class="flex flex-wrap gap-1.5">
          <li v-for="site in similar" :key="site">
            <RhChip>{{ site }}</RhChip>
          </li>
        </ul>
      </div>

      <p v-if="!preview.expired" class="text-[13px] text-fg-3">
        {{ $t("research.serpPreview.fetchedAt", { date: stamp }) }}
        <AppCapabilityGate capability="project.spend" :project-id="projectId">
          ·
          <button
            type="button"
            class="cursor-pointer text-blue-ink underline underline-offset-2"
            @click="$emit('refresh')"
          >
            {{ $t("research.serpPreview.renew") }}
          </button>
        </AppCapabilityGate>
      </p>
    </template>
  </div>
</template>
