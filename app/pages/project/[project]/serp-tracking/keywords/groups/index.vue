<script setup lang="ts">
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";

definePageMeta({ middleware: "auth", layout: "app", title: "SERP-Gruppen" });

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
  rankedCount: number;
};

// SSR cookie forwarding — without this, a direct/refresh load of this page
// 401s server-side (auth.api.getSession sees no session), useAsyncData's
// `default` kicks in, and the page renders "no groups" even when groups
// exist. Same pattern as useKeywordRankings.ts's fetchOptionsForSsr() and
// the rankings page's inline groupsFetchOptions.
const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, refresh } = await useAsyncData(
  `tracked-keyword-groups:${projectId}`,
  () =>
    $fetch<{ groups: TrackedKeywordGroupDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

const showForm = ref(false);
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

async function onSubmit(payload: { name: string; rules: KeywordGroupRuleInput[] }) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`, {
      method: "POST",
      body: payload,
    });
    showForm.value = false;
    await refresh();
  } catch {
    errorMessage.value = t("serp.groups.errorCreate");
  } finally {
    submitting.value = false;
  }
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.groups.title") },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="$t('serp.groups.title')" :crumbs="crumbs">
      <template #actions>
        <Button @click="showForm = true">{{ $t("serp.groups.newGroupButton") }}</Button>
      </template>
    </AppPrototypePageHeader>
    <Dialog v-model:open="showForm">
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ $t("serp.groups.dialogTitle") }}</DialogTitle>
          <DialogDescription>
            {{ $t("serp.groups.dialogDescription") }}
          </DialogDescription>
        </DialogHeader>
        <AppTrackedKeywordGroupForm
          :submitting="submitting"
          :error-message="errorMessage"
          @submit="onSubmit"
          @cancel="showForm = false"
        />
      </DialogContent>
    </Dialog>

    <section class="prototype-content space-y-4">
      <AppEmptyState
        v-if="data.groups.length === 0"
        icon="lucide:folder"
        :title="$t('serp.groups.emptyStateTitle')"
        :description="$t('serp.groups.empty')"
      />
      <div v-else class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <NuxtLink
          v-for="group in data.groups"
          :key="group.id"
          :to="localePath(`/project/${projectId}/serp-tracking/keywords/groups/${group.id}`)"
          class="prototype-card block p-4 hover:border-primary"
        >
          <h3 class="text-sm font-semibold">{{ group.name }}</h3>
          <p class="mt-2 text-xs text-muted-foreground">
            {{ $t("serp.groups.keywordCount", { count: group.keywordCount }) }}
          </p>
          <p class="text-xs text-muted-foreground">
            {{ $t("serp.detail.avgPosition") }}: {{ group.avgPosition ?? "—" }}
            <span v-if="group.keywordCount > 0" class="text-muted-foreground/70">
              ({{ $t("serp.rankings.kpiAvgPositionCoverage", { ranked: group.rankedCount, total: group.keywordCount }) }})
            </span>
          </p>
        </NuxtLink>
      </div>
    </section>
  </div>
</template>
