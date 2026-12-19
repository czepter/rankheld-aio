<script setup lang="ts">
import {
  DETAIL_TABLE_CLASS,
  DETAIL_TABLE_SCROLL_CLASS,
  formatCount,
} from "~~/shared/utils/detail-format";

const props = defineProps<{
  projectId: string;
  filterQueryString: string;
  keywords: Array<{
    id: string;
    keyword: string;
    position: number | null;
    /** Already signed for improvement. */
    change: number | null;
  }>;
  /** Search volume by tracked keyword id; null while it is unknown. */
  volumes: ReadonlyMap<string, number | null> | null;
  volumesFailed: boolean;
}>();

defineEmits<{ retry: [] }>();

const localePath = useLocalePath();

const link = (id: string) =>
  localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${encodeURIComponent(id)}?${props.filterQueryString}`,
  );
</script>

<template>
  <section class="mt-[34px] min-w-0">
    <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h2 class="text-[17px] font-medium text-fg">
        {{ $t("detail.page.tracked.title") }}
      </h2>
      <span class="text-[14.5px] text-fg-2">
        {{ $t("detail.page.tracked.subtitle") }}
      </span>
    </div>
    <AppDetailState
      v-if="volumesFailed"
      kind="error"
      :message="$t('detail.page.tracked.volumeError')"
      compact
      @retry="$emit('retry')"
    />
    <div :class="DETAIL_TABLE_SCROLL_CLASS">
      <table :class="DETAIL_TABLE_CLASS">
        <thead>
          <tr>
            <th>{{ $t("detail.page.tracked.keyword") }}</th>
            <th class="text-right">{{ $t("detail.metrics.positionPlain") }}</th>
            <th class="text-right">{{ $t("detail.metrics.change") }}</th>
            <th v-if="volumes" class="text-right">
              {{ $t("detail.metrics.searchVolume") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in keywords" :key="row.id">
            <td class="w-full max-w-0 min-w-[150px]">
              <NuxtLink
                :to="link(row.id)"
                class="block truncate hover:underline"
                :title="row.keyword"
              >
                {{ row.keyword }}
              </NuxtLink>
            </td>
            <td class="text-right">{{ row.position ?? "—" }}</td>
            <td class="text-right">
              <AppRankDeltaCell :change="row.change" />
            </td>
            <td v-if="volumes" class="text-right">
              {{
                volumes.get(row.id) == null
                  ? "—"
                  : formatCount(volumes.get(row.id)!)
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
