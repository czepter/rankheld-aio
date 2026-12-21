<script setup lang="ts">
import type { StartPageChecklist } from "~~/shared/utils/start-page-checklist";

/* What only the owner can judge about the start page. */
const props = defineProps<{ projectId: string }>();

const list = useSectionResource<StartPageChecklist>(
  props.projectId,
  "website-check/checklist",
);
const items = computed(() => list.data.value?.items ?? []);
const done = computed(() => items.value.filter((item) => item.checked).length);
const saveFailed = ref(false);
const saving = ref(false);

async function toggle(id: string) {
  if (saving.value) return;
  saving.value = true;
  saveFailed.value = false;
  const checked = items.value
    .filter((item) => (item.id === id ? !item.checked : item.checked))
    .map((item) => item.id);
  try {
    list.data.value = await $fetch<StartPageChecklist>(
      `/api/projects/${encodeURIComponent(props.projectId)}/website-check/checklist`,
      { method: "PUT", body: { checked } },
    );
  } catch {
    saveFailed.value = true;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppDetailState
    v-if="list.status.value === 'error'"
    kind="error"
    :message="$t('websiteCheck.startpage.loadError')"
    @retry="list.refresh()"
  />
  <RhCard v-else-if="items.length" :title="$t('websiteCheck.startpage.title')">
    <template #actions>
      <span class="text-sm text-fg-2">
        {{
          $t("websiteCheck.startpage.progress", {
            done,
            total: items.length,
          })
        }}
      </span>
    </template>
    <AppReadOnlyFields capability="project.write">
      <ul class="mt-3.5 flex flex-wrap gap-x-7 gap-y-3 max-sm:flex-col">
        <li v-for="item in items" :key="item.id">
          <label
            class="flex cursor-pointer items-center gap-2.5 text-sm text-fg"
          >
            <input
              type="checkbox"
              class="size-4 cursor-pointer accent-fg"
              :checked="item.checked"
              :disabled="saving"
              @change="toggle(item.id)"
            />
            {{ $t(`websiteCheck.startpage.item.${item.id}`) }}
          </label>
        </li>
      </ul>
    </AppReadOnlyFields>
    <p v-if="saveFailed" class="mt-3 text-sm text-red" role="alert">
      {{ $t("websiteCheck.saveError") }}
    </p>
  </RhCard>
</template>
