<script setup lang="ts">
import type { ProjectPageListItem } from "~/composables/useProjectData";
import {
  displayProjectRelativeUrl,
  displayUrl,
} from "~/utils/prototype-format";
import { normalizePageUrl } from "~/utils/project-page-paths";

/* Picks the target page of a search query. */
const props = defineProps<{
  projectId: string;
  projectDomain: string | null;
  currentTarget: { id: string | null; url: string } | null;
  saving: boolean;
  errorMessage: string | null;
}>();

const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ select: [pageId: string] }>();

useReturnFocus(open);

const { t } = useI18n();
const search = ref("");

const request = useAsyncData(
  `project-target-picker-pages:${props.projectId}`,
  () =>
    $fetch<{ pages: ProjectPageListItem[] }>(
      `/api/projects/${encodeURIComponent(props.projectId)}/pages?mode=all`,
    ),
  { immediate: false, server: false },
);

watch(open, (isOpen) => {
  if (!isOpen) return;
  search.value = "";
  void request.execute();
});

const targetPageDisplayRows = computed(() => {
  const term = search.value.trim().toLowerCase();
  const rows = (request.data.value?.pages ?? []).map((page) => {
    const shortUrl = displayProjectRelativeUrl(page.url, props.projectDomain);
    const title = page.title?.trim() || t("detail.keyword.target.untitled");
    return {
      ...page,
      displayTitle: title,
      displayUrl: shortUrl,
      searchText: `${title} ${shortUrl} ${displayUrl(page.url)}`.toLowerCase(),
    };
  });
  return term ? rows.filter((page) => page.searchText.includes(term)) : rows;
});

const isCurrent = (page: ProjectPageListItem) => {
  const target = props.currentTarget;
  if (!target) return false;
  if (target.id && target.id === page.id) return true;
  return normalizePageUrl(target.url) === normalizePageUrl(page.url);
};
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-w-[min(42rem,calc(100vw-2rem))] grid-cols-1">
      <DialogHeader>
        <DialogTitle>{{ $t("detail.keyword.target.set") }}</DialogTitle>
        <DialogDescription class="sr-only">
          {{ $t("detail.keyword.target.description") }}
        </DialogDescription>
      </DialogHeader>
      <label class="grid gap-1.5 text-[13px] text-fg-2">
        {{ $t("detail.keyword.target.search") }}
        <Input v-model="search" type="search" />
      </label>
      <p v-if="errorMessage" role="alert" class="text-sm text-red">
        {{ errorMessage }}
      </p>
      <AppDetailState
        v-if="request.error.value"
        kind="error"
        compact
        @retry="request.execute()"
      />
      <AppDetailState v-else-if="!request.data.value" kind="loading" compact />
      <ul
        v-else
        class="max-h-[50vh] min-w-0 divide-y divide-line-soft overflow-y-auto rounded-md border border-line"
      >
        <li v-for="page in targetPageDisplayRows" :key="page.id">
          <button
            type="button"
            class="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-raised disabled:cursor-wait disabled:opacity-70"
            :disabled="saving"
            @click="emit('select', page.id)"
          >
            <span class="min-w-0">
              <span class="block truncate font-medium">
                {{ page.displayTitle }}
              </span>
              <span
                class="mt-0.5 block truncate font-mono text-xs text-fg-3"
                :title="page.url"
              >
                {{ page.displayUrl }}
              </span>
            </span>
            <RhChip v-if="isCurrent(page)">
              {{ $t("detail.keyword.target.current") }}
            </RhChip>
          </button>
        </li>
        <li
          v-if="targetPageDisplayRows.length === 0"
          class="px-3 py-6 text-sm text-fg-2"
        >
          {{ $t("detail.keyword.target.noPages") }}
        </li>
      </ul>
    </DialogContent>
  </Dialog>
</template>
