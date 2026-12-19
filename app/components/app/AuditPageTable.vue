<script setup lang="ts">
import { statusTone } from "~/utils/audit-model";
import { formatCount } from "~~/shared/utils/detail-format";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import type { AuditPageDto } from "~~/shared/types/audit";

/* What a running audit has just checked, newest first. */
const props = defineProps<{
  pages: AuditPageDto[];
  /** Pages of this host are shown as a path. */
  startUrl: string;
}>();

const path = (url: string) => displayProjectRelativeUrl(url, props.startUrl);

const head = "px-3.5 py-2.5 font-medium whitespace-nowrap";
const cell = "px-3.5 py-2.5 whitespace-nowrap";
</script>

<template>
  <div class="relative overflow-x-auto">
    <table class="w-full text-sm text-fg">
      <thead>
        <tr class="border-b border-line text-left text-[13px] text-fg-2">
          <th :class="head">{{ $t("audit.pages.url") }}</th>
          <th :class="head">{{ $t("audit.pages.result") }}</th>
          <th :class="head">{{ $t("audit.pages.status") }}</th>
          <th :class="[head, 'text-right']">{{ $t("audit.pages.words") }}</th>
          <th :class="[head, 'text-right']">
            {{ $t("audit.pages.responseTime") }}
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-line-soft">
        <tr v-for="page in pages" :key="page.url">
          <td :class="[cell, 'w-full max-w-0 min-w-[150px]']">
            <a
              :href="page.url"
              target="_blank"
              rel="noopener noreferrer nofollow"
              class="block truncate font-mono text-[13px] hover:underline"
              :title="page.url"
            >
              {{ path(page.url) }}
            </a>
          </td>
          <td :class="cell">{{ $t(`audit.result.${page.crawlResult}`) }}</td>
          <td :class="cell">
            <RhChip
              v-if="page.statusCode !== null"
              :tone="statusTone(page.statusCode)"
            >
              {{ page.statusCode }}
            </RhChip>
            <span v-else class="text-fg-3">—</span>
          </td>
          <td :class="[cell, 'text-right tabular-nums']">
            {{ page.wordCount === null ? "—" : formatCount(page.wordCount) }}
          </td>
          <td :class="[cell, 'text-right tabular-nums']">
            {{
              page.responseTimeMs === null
                ? "—"
                : `${formatCount(page.responseTimeMs)} ms`
            }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
