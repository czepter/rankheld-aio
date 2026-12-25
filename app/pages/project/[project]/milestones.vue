<script setup lang="ts">
import { firstOpenKey } from "~/utils/milestones";
import { sectionState } from "~/utils/section-state";
import type {
  MilestoneKey,
  MilestonesResponse,
} from "~~/shared/types/milestones";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.groups.milestones",
});

const route = useRoute();
const { t } = useI18n();
const projectId = route.params.project as string;

/* Without an id this loads the project list only, which the sidebar shares. */
const { projects } = await useProjectData();
if (!projects.value.some((item) => item.id === projectId)) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}

useHead({ title: () => t("milestones.title") });

const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const { data, status, refresh } = await useAsyncData(
  `milestones-${projectId}`,
  () =>
    $fetch<MilestonesResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/milestones`,
      { headers },
    ),
  { default: () => null },
);
const state = computed(() => sectionState(status.value, data.value));
const tracks = computed(() => data.value?.tracks ?? []);

/* The first track with data is open on load; the reader's choice, even
   "nothing open", stays when the data is loaded again. */
const chosen = ref<{ key: MilestoneKey | null } | null>(null);
const selected = computed<MilestoneKey | null>({
  get: () => (chosen.value ? chosen.value.key : firstOpenKey(tracks.value)),
  set: (key) => {
    chosen.value = { key };
  },
});
</script>

<template>
  <div class="px-4 pt-6 pb-14 md:px-[34px] md:pt-[30px]">
    <RhPageHeader :title="t('milestones.title')" />

    <div v-if="state === 'loading'" class="mt-6 space-y-6" role="status">
      <span class="sr-only">{{ t("milestones.loading") }}</span>
      <div
        class="h-64 animate-pulse rounded-xl bg-card shadow-card"
        aria-hidden="true"
      />
      <div
        class="h-80 animate-pulse rounded-xl bg-card shadow-card"
        aria-hidden="true"
      />
    </div>
    <AppChanceState
      v-else-if="state === 'failed'"
      class="mt-6"
      :title="t('milestones.failed')"
    >
      <RhButton variant="secondary" @click="refresh()">
        {{ t("milestones.retry") }}
      </RhButton>
    </AppChanceState>
    <template v-else>
      <div class="mt-6">
        <AppMilestoneTiles
          v-model:selected="selected"
          :tracks="tracks"
          :project-id="projectId"
        />
      </div>
      <h2 class="mt-10 mb-3.5 text-[17px] font-medium text-fg">
        {{ t("milestones.levels") }}
      </h2>
      <AppMilestoneLevels :tracks="tracks" />
    </template>
  </div>
</template>
