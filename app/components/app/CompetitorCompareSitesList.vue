<script setup lang="ts">
import { formatIsoDay } from "~~/shared/utils/detail-format";

type KeywordPresence = {
  cuid: string;
  keyword: string;
  position: number | null;
  lastSeenDate: string;
  compareSitesDays: number;
  measuredDays: number;
};

const props = defineProps<{
  keywords: KeywordPresence[];
  measuredDays: number;
  projectId: string;
}>();

const localePath = useLocalePath();

function keywordHref(cuid: string) {
  return localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${cuid}`,
  );
}
</script>

<template>
  <div class="prototype-card overflow-x-auto">
    <p
      v-if="measuredDays === 0"
      class="p-4 text-center text-xs text-muted-foreground"
    >
      {{ $t("serp.competitors.detail.compareSites.noMeasurements") }}
    </p>
    <p
      v-else-if="keywords.length === 0"
      class="p-4 text-center text-xs text-muted-foreground"
    >
      {{ $t("serp.competitors.detail.compareSites.empty") }}
    </p>
    <table v-else class="w-full text-sm">
      <thead>
        <tr
          class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
        >
          <th class="px-3 py-2 text-left font-medium">
            {{ $t("serp.competitors.detail.compareSites.keyword") }}
          </th>
          <th class="whitespace-nowrap px-3 py-2 text-right font-medium">
            {{ $t("serp.competitors.detail.compareSites.position") }}
          </th>
          <th class="whitespace-nowrap px-3 py-2 text-right font-medium">
            {{ $t("serp.competitors.detail.compareSites.presence") }}
          </th>
          <th class="whitespace-nowrap px-3 py-2 text-right font-medium">
            {{ $t("serp.competitors.detail.compareSites.lastSeen") }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="entry in keywords"
          :key="entry.cuid"
          class="border-b border-border last:border-0"
        >
          <td class="break-words px-3 py-2">
            <NuxtLink
              :to="keywordHref(entry.cuid)"
              class="hover:text-primary"
              >{{ entry.keyword }}</NuxtLink
            >
          </td>
          <td class="whitespace-nowrap px-3 py-2 text-right tabular-nums">
            {{ entry.position ?? "—" }}
          </td>
          <td class="whitespace-nowrap px-3 py-2 text-right tabular-nums">
            {{
              $t(
                "serp.competitors.compareSites.count",
                {
                  present: entry.compareSitesDays,
                  total: entry.measuredDays,
                },
                entry.measuredDays,
              )
            }}
          </td>
          <td class="whitespace-nowrap px-3 py-2 text-right tabular-nums">
            {{ formatIsoDay(entry.lastSeenDate) }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
