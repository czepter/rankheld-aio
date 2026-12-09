<script setup lang="ts">
import type {
  CreateTrackedKeywordsResponse,
  KeywordRankingDetail,
  SerpSnapshot,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import { relatedSearches } from "~/utils/serp-snapshot-insights";

/* Searches Google lists as related. A tracked one links to its keyword page
   with its position; the others can be tracked in place, with this keyword's
   device, place and language. */
const props = defineProps<{
  projectId: string;
  snapshot: SerpSnapshot;
  detail: Pick<
    KeywordRankingDetail,
    "device" | "locationCode" | "languageCode"
  >;
  tracked: readonly TrackedKeywordDto[];
  /** The keyword page of a tracked keyword. */
  pathFor: (id: string) => string;
}>();

const emit = defineEmits<{ (e: "tracked"): void }>();

const { t } = useI18n();
const { $toast } = useNuxtApp();

const rows = computed(() =>
  relatedSearches(props.snapshot, props.tracked, props.detail),
);

const pending = ref<string[]>([]);

async function track(query: string) {
  if (pending.value.includes(query)) return;
  pending.value = [...pending.value, query];
  try {
    await $fetch<CreateTrackedKeywordsResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/tracked-keywords`,
      {
        method: "POST",
        body: {
          keywords: [query],
          device: props.detail.device,
          locationCode: props.detail.locationCode,
          languageCode: props.detail.languageCode,
        },
      },
    );
    /* The list reloads; the row turns into the tracked state with it. */
    emit("tracked");
  } catch {
    $toast.error(t("serp.detail.relatedSearches.trackError"));
  } finally {
    pending.value = pending.value.filter((item) => item !== query);
  }
}
</script>

<template>
  <RhRowList
    v-if="rows.length > 0"
    :title="t('serp.detail.relatedSearches.title')"
  >
    <dl class="mt-1 divide-y divide-line-soft">
      <div
        v-for="row in rows"
        :key="row.query"
        class="flex items-baseline justify-between gap-4 py-2.5 text-sm"
      >
        <dt class="min-w-0 [overflow-wrap:anywhere]">
          <NuxtLink
            v-if="row.tracked"
            :to="pathFor(row.tracked.id)"
            class="text-blue-ink hover:underline"
            >{{ row.query }}</NuxtLink
          >
          <span v-else class="text-fg-2">{{ row.query }}</span>
        </dt>
        <dd class="shrink-0 text-right">
          <span v-if="row.tracked" class="text-fg">{{
            row.tracked.position === null
              ? t("serp.detail.relatedSearches.unranked")
              : t("detail.keyword.rail.shortPosition", {
                  position: row.tracked.position,
                })
          }}</span>
          <button
            v-else
            type="button"
            class="cursor-pointer text-blue-ink hover:underline disabled:cursor-default disabled:text-fg-3 disabled:no-underline"
            :disabled="pending.includes(row.query)"
            @click="track(row.query)"
          >
            {{
              pending.includes(row.query)
                ? t("serp.detail.relatedSearches.tracking")
                : t("serp.detail.relatedSearches.track")
            }}
          </button>
        </dd>
      </div>
    </dl>
  </RhRowList>
</template>
