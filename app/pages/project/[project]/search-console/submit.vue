<script setup lang="ts">
import { submissionTone } from "~/utils/bing-crawl-view";
import { formatBingCount, type BingQuotaAnswer } from "~/utils/bing-section";
import { localeTag } from "~~/shared/utils/locale-tag";
import { sectionState } from "~/utils/section-state";
import { useBingStatus } from "~/composables/useBingStatus";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.searchConsole.submit",
});

/* Sends URLs to Bing and shows today's quota and what was sent before. */

const route = useRoute();
const { t, locale } = useI18n();
const projectId = route.params.project as string;
const listLabels = useRhListLabels();

const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);
if (!project.value) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}
useHead({ title: () => `URL-Einreichung – ${project.value?.name ?? ""}` });

type LogItem = {
  id: string;
  createdAt: string;
  urlCount: number;
  result: string;
};

const { data: status } = useBingStatus(projectId);
/* Submitting needs working access. With expired access the gate says so and
   the form stays away; the log of earlier submissions is still there. */
const usable = computed(
  () => status.value?.connected === true && status.value.gate === "ok",
);

/* Today's quota comes from Bing, so it is asked in the browser. */
const { data: quota, status: quotaStatus } = useAsyncData(
  `bing-quota:${projectId}`,
  async () =>
    usable.value
      ? $fetch<BingQuotaAnswer>(
          `/api/projects/${encodeURIComponent(projectId)}/bing/quota`,
        )
      : null,
  { server: false, lazy: true, default: () => null, watch: [usable] },
);
const quotaState = computed(() => sectionState(quotaStatus.value, quota.value));
const quotaNow = ref<BingQuotaAnswer | null>(null);
watch(quota, (next) => (quotaNow.value = next), { immediate: true });

const log = await useSectionResource<{ total: number; items: LogItem[] }>(
  projectId,
  "bing/submissions",
  "limit=20",
);
const logState = computed(() => sectionState(log.status.value, log.data.value));

const when = (iso: string) =>
  new Date(iso).toLocaleString(localeTag(locale.value), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const columns = computed(() => [
  { key: "time", label: t("bing.submit.time") },
  { key: "urls", label: t("bing.submit.urls"), align: "right" as const },
  { key: "result", label: t("bing.submit.result") },
]);
const rows = computed(() =>
  (log.data.value?.items ?? []).map((item) => ({
    time: when(item.createdAt),
    urls: item.urlCount,
    result: item.result,
  })),
);

function submitted(next: BingQuotaAnswer) {
  quotaNow.value = next;
  void log.refresh();
}
</script>

<template>
  <div class="px-4 pt-5 pb-14 md:px-[34px] md:pt-[30px]">
    <RhPageHeader :title="$t('bing.submit.title')" />

    <BingConnectGate :project-id="projectId" class="mt-[30px]">
      <template v-if="usable">
        <BingQuotaCard :quota="quotaNow" :state="quotaState" />
        <AppCapabilityGate
          capability="project.write"
          :label="$t('bing.submit.send')"
          class="mt-[22px]"
        >
          <BingSubmitForm
            class="mt-[22px]"
            :project-id="projectId"
            :quota="quotaNow"
            @submitted="submitted"
          />
        </AppCapabilityGate>
      </template>

      <section :class="usable ? 'mt-10' : ''">
        <h2 class="mb-3.5 text-[17px] font-medium text-fg">
          {{ $t("bing.submit.recent") }}
        </h2>
        <RhListTable
          :columns="columns"
          :rows="rows"
          :state="logState"
          :page-size="10"
          :empty-text="$t('bing.submit.recentEmpty')"
          :labels="listLabels"
          data-bing-log
        >
          <template #cell-urls="{ row }">
            {{ formatBingCount(row.urls as number, locale) }}
          </template>
          <template #cell-result="{ row }">
            <RhChip :tone="submissionTone(String(row.result))">
              {{ $t(`bing.submit.results.${row.result}`) }}
            </RhChip>
          </template>
        </RhListTable>
      </section>
    </BingConnectGate>
  </div>
</template>
