<script setup lang="ts">
import { formatAveragePosition, urlPath } from "~~/shared/utils/detail-format";

type RivalPage = {
  url: string;
  title: string | null;
  keywordCount: number;
  avgPosition: number | null;
};

const props = defineProps<{ pages: RivalPage[] }>();

const VISIBLE = 3;
const showAll = ref(false);

const rows = computed(() =>
  showAll.value ? props.pages : props.pages.slice(0, VISIBLE),
);
</script>

<template>
  <div class="min-w-0">
    <RhRowList :title="$t('serp.competitors.detail.rivalPagesTitle')">
      <p v-if="pages.length === 0" class="py-3.5 text-sm text-fg-2">
        {{ $t("serp.competitors.detail.rivalPages.empty") }}
      </p>
      <!-- A foreign domain has no page record here, so the live URL is the
           only target. -->
      <div v-for="page in rows" :key="page.url" class="py-3.5">
        <a
          :href="page.url"
          target="_blank"
          rel="noopener noreferrer"
          class="block truncate font-mono text-[13.5px] text-fg hover:underline"
          :title="page.title ?? page.url"
        >
          {{ urlPath(page.url) }}
        </a>
        <p class="mt-0.5 text-[13.5px] text-fg-2">
          {{
            $t(
              "detail.competitor.pageFacts",
              {
                count: page.keywordCount,
                position: formatAveragePosition(page.avgPosition),
              },
              page.keywordCount,
            )
          }}
        </p>
      </div>
    </RhRowList>
    <button
      v-if="pages.length > VISIBLE"
      type="button"
      class="rh-link mt-2 cursor-pointer text-[13.5px]"
      :aria-expanded="showAll"
      @click="showAll = !showAll"
    >
      {{
        showAll
          ? $t("detail.common.showLess")
          : $t("detail.common.showAll", { count: pages.length })
      }}
    </button>
  </div>
</template>
