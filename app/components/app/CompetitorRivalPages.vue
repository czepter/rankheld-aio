<script setup lang="ts">
type RivalPage = {
  url: string;
  title: string | null;
  keywordCount: number;
  avgPosition: number | null;
};

defineProps<{ pages: RivalPage[] }>();
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <p
      v-if="pages.length === 0"
      class="p-4 text-center text-xs text-muted-foreground"
    >
      {{ $t("serp.competitors.detail.rivalPages.empty") }}
    </p>
    <table v-else class="w-full text-sm">
      <thead>
        <tr
          class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
        >
          <th class="px-3 py-2 text-left font-medium">
            {{ $t("serp.competitors.detail.rivalPages.page") }}
          </th>
          <th class="px-3 py-2 text-right font-medium">
            {{ $t("serp.competitors.detail.rivalPages.keywords") }}
          </th>
          <th class="px-3 py-2 text-right font-medium">
            {{ $t("serp.competitors.columns.avgPosition") }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="page in pages"
          :key="page.url"
          class="border-b border-border last:border-0"
        >
          <td class="px-3 py-2">
            <AppRankingPageCell
              :url="page.url"
              :title="page.title"
              :cannibalization-urls="[]"
            />
          </td>
          <td class="px-3 py-2 text-right font-mono tabular-nums">
            {{ page.keywordCount }}
          </td>
          <td class="px-3 py-2 text-right font-mono tabular-nums">
            {{ page.avgPosition ?? "—" }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
