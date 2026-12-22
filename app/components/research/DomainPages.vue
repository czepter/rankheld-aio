<script setup lang="ts">
/* The pages table of a domain search. */
import { computed } from "vue";

import type {
  DomainPageRow,
  DomainPageSortKey,
  DomainSort,
} from "~~/shared/types/domain-research";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import { formatNumber } from "~/utils/research-ui";

const props = defineProps<{
  rows: DomainPageRow[];
  sort: DomainSort<DomainPageSortKey>;
  host: string;
}>();
const emit = defineEmits<{ sort: [column: DomainPageSortKey] }>();

const { t, locale } = useI18n();

const number = (value: number | null) => formatNumber(value, locale.value);
const path = (url: string) => displayProjectRelativeUrl(url, props.host);
const top = computed(() =>
  Math.max(0, ...props.rows.map((row) => row.estimatedTraffic ?? 0)),
);
const share = (value: number | null) =>
  top.value > 0 && value ? Math.max(3, (value / top.value) * 100) : 0;
</script>

<template>
  <div class="overflow-x-auto">
    <table class="w-full text-sm" data-domain-pages>
      <thead class="border-b border-line text-[13px] text-fg-2">
        <tr>
          <th scope="col" class="px-3.5 py-3 text-left font-normal">
            {{ t("research.domain.columns.page") }}
          </th>
          <ResearchSortHeader
            :label="t('research.domain.columns.traffic')"
            column="traffic"
            :sort="sort"
            @sort="emit('sort', 'traffic')"
          />
          <ResearchSortHeader
            :label="t('research.shared.keywords')"
            column="keywordCount"
            :sort="sort"
            right
            @sort="emit('sort', 'keywordCount')"
          />
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.url"
          class="border-b border-line-soft last:border-b-0"
        >
          <td
            class="max-w-[200px] truncate px-3.5 py-3 font-mono text-[12.5px] text-fg sm:max-w-[520px]"
            :title="row.url"
          >
            {{ path(row.url) }}
          </td>
          <td class="px-3.5 py-3">
            <span class="flex items-center gap-2.5">
              <span class="hidden w-[88px] sm:block" aria-hidden="true">
                <span
                  v-if="share(row.estimatedTraffic)"
                  class="block h-1.5 rounded-r-full bg-blue"
                  :style="{ width: `${share(row.estimatedTraffic)}%` }"
                />
              </span>
              <span class="tabular-nums">{{
                number(row.estimatedTraffic)
              }}</span>
            </span>
          </td>
          <td class="px-3.5 py-3 text-right tabular-nums">
            {{ number(row.keywordCount) }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
