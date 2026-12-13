<script setup lang="ts">
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { shortDay } from "~/utils/audit-results";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import type {
  CheckHistory,
  CheckState,
  WebsiteCheckList,
} from "~~/shared/types/check-state";

/* One check over the runs, and the pages it is open on now. */
const props = defineProps<{
  projectId: string;
  /** URLs of this host are shown as paths. */
  baseUrl: string;
}>();
/** The check to show; `null` keeps the sheet closed. */
const checkId = defineModel<string | null>("checkId", { required: true });

const localePath = useLocalePath();
const open = computed({
  get: () => checkId.value !== null,
  set: (value) => {
    if (!value) checkId.value = null;
  },
});
useReturnFocus(open);

/* The title stays while the sheet slides out. */
const shown = ref<string | null>(null);
const history = ref<CheckHistory | null>(null);
const list = ref<WebsiteCheckList | null>(null);
const failed = ref(false);

async function load(id: string) {
  const base = `/api/projects/${encodeURIComponent(props.projectId)}/website-check`;
  failed.value = false;
  history.value = null;
  try {
    const [runs, pages] = await Promise.all([
      $fetch<CheckHistory>(`${base}/history?check=${encodeURIComponent(id)}`),
      $fetch<WebsiteCheckList>(`${base}/list`),
    ]);
    if (checkId.value !== id) return;
    history.value = runs;
    list.value = pages;
  } catch {
    if (checkId.value === id) failed.value = true;
  }
}

watch(
  checkId,
  (id) => {
    if (!id) return;
    shown.value = id;
    void load(id);
  },
  { immediate: true },
);

const affected = computed(
  () =>
    list.value?.pages.filter(
      (page) => !!shown.value && page.open.includes(shown.value),
    ) ?? [],
);

const SEGMENTS: { state: CheckState; class: string }[] = [
  { state: "red", class: "bg-red" },
  { state: "yellow", class: "bg-amber" },
  { state: "green", class: "bg-green" },
  { state: "unchecked", class: "bg-track" },
];
const total = (run: CheckHistory["runs"][number]) =>
  run.red + run.yellow + run.green + run.unchecked;
const segments = (run: CheckHistory["runs"][number]) =>
  SEGMENTS.filter((segment) => run[segment.state] > 0);

const pageLink = (pageId: string) =>
  localePath(
    `/project/${props.projectId}/onpage/pages/${pageId}?tab=website-check`,
  );
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      :close-label="$t('detail.common.close')"
      :aria-describedby="undefined"
      class="w-full max-w-full gap-0 overflow-y-auto border-line bg-overlay px-5 py-[26px] text-fg sm:max-w-[520px] sm:px-7"
    >
      <SheetTitle class="pr-8 font-serif text-2xl font-normal text-fg">
        {{ shown ? $t(`audit.checks.${shown}.title`) : "" }}
      </SheetTitle>

      <AppDetailState
        v-if="failed"
        class="mt-4"
        kind="error"
        compact
        @retry="shown && load(shown)"
      />
      <AppDetailState
        v-else-if="!history"
        class="mt-4"
        kind="loading"
        compact
      />
      <template v-else>
        <p class="mt-1.5 text-sm text-fg-2">
          {{ $t("websiteCheck.history.affected", affected.length) }}
        </p>

        <ul class="mt-4">
          <li
            v-for="run in history.runs"
            :key="run.runId"
            class="flex items-center gap-3 border-b border-line-soft py-2.5 text-sm last:border-b-0"
          >
            <span class="w-14 shrink-0 text-fg-2">
              {{ run.startedAt ? shortDay(run.startedAt) : "–" }}
            </span>
            <span
              class="flex h-2 flex-1 overflow-hidden rounded-full bg-track"
              aria-hidden="true"
            >
              <span
                v-for="segment in segments(run)"
                :key="segment.state"
                :class="segment.class"
                :style="{
                  width: `${(run[segment.state] / total(run)) * 100}%`,
                }"
              />
            </span>
            <span class="flex shrink-0 justify-end gap-2.5 tabular-nums">
              <span
                v-for="segment in segments(run)"
                :key="segment.state"
                class="flex items-center gap-1"
              >
                <AppWebsiteCheckLight :state="segment.state" />
                {{ run[segment.state] }}
              </span>
            </span>
          </li>
        </ul>

        <template v-if="affected.length">
          <h3 class="mt-7 mb-1 text-sm font-medium">
            {{ $t("websiteCheck.history.pages") }}
          </h3>
          <ul>
            <li
              v-for="page in affected"
              :key="page.url"
              class="flex items-center gap-2.5 border-b border-line-soft py-2.5 last:border-b-0"
            >
              <AppWebsiteCheckLight :state="page.light" />
              <NuxtLink
                v-if="page.pageId"
                :to="pageLink(page.pageId)"
                class="rh-link font-mono text-[13px] break-all"
                @click="checkId = null"
              >
                {{ displayProjectRelativeUrl(page.url, baseUrl) }}
              </NuxtLink>
              <span v-else class="font-mono text-[13px] break-all">
                {{ displayProjectRelativeUrl(page.url, baseUrl) }}
              </span>
            </li>
          </ul>
        </template>
      </template>
    </SheetContent>
  </Sheet>
</template>
