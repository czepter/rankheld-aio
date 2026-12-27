<script setup lang="ts">
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { SEVERITY_COLOR } from "~/utils/audit-results";
import { formatCount } from "~~/shared/utils/detail-format";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";
import type { AuditPageDto } from "~~/shared/types/audit";
import { structuredDataMessage } from "~~/shared/utils/structured-data-messages";

/*
 * What the crawl saw of a URL Rankheld has no page for, and what it found
 * wrong with it.
 */
const props = defineProps<{ page: AuditPageDto | null; startUrl: string }>();
const open = defineModel<boolean>("open", { required: true });

const { t } = useI18n();

const structured = computed(() => props.page?.structuredData ?? null);
const message = (code: string) =>
  structuredDataMessage(code, (key, params) => t(key, params ?? {}));

const facts = computed(() => {
  const page = props.page;
  if (!page) return [];
  const number = (value: number | null) =>
    value === null ? "—" : formatCount(value);
  const fact = (key: string, label: string, value: string | null) => ({
    key,
    label: t(label),
    value: value || "—",
  });
  return [
    fact("status", "audit.pages.status", number(page.statusCode)),
    fact("result", "audit.pages.result", t(`audit.result.${page.crawlResult}`)),
    fact("title", "audit.pages.title", page.title),
    fact("description", "audit.panel.description", page.metaDescription),
    fact("h1", "audit.panel.h1", number(page.h1Count)),
    fact("words", "audit.pages.words", number(page.wordCount)),
    fact("images", "audit.panel.images", number(page.imageCount)),
    fact("canonical", "audit.panel.canonical", page.canonicalUrl),
    fact("robots", "audit.panel.robots", page.metaRobots),
    fact("depth", "audit.panel.depth", number(page.clickDepth)),
    fact("inbound", "audit.panel.inbound", number(page.inboundInternalLinks)),
    fact(
      "responseTime",
      "audit.pages.responseTime",
      page.responseTimeMs === null
        ? null
        : `${formatCount(page.responseTimeMs)} ms`,
    ),
  ];
});
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      class="w-full gap-0 overflow-y-auto p-6 sm:max-w-[470px]"
      :aria-describedby="undefined"
    >
      <template v-if="page">
        <SheetTitle class="pr-8 font-mono text-sm break-all text-fg">
          {{ displayProjectRelativeUrl(page.url, startUrl) }}
        </SheetTitle>
        <a
          :href="page.url"
          target="_blank"
          rel="noopener noreferrer nofollow"
          class="rh-link mt-2 inline-block text-sm"
        >
          {{ $t("audit.panel.open") }}
        </a>

        <h3 class="mt-6 text-[15px] font-medium text-fg">
          {{ $t("audit.panel.findings") }}
        </h3>
        <p v-if="!page.findings.length" class="mt-2 text-sm text-fg-2">
          {{ $t("audit.panel.noFindings") }}
        </p>
        <ul v-else class="mt-1 divide-y divide-line-soft">
          <li
            v-for="finding in page.findings"
            :key="finding.checkId"
            class="py-3 text-sm"
          >
            <p class="flex items-center gap-2 text-fg">
              <span
                class="size-2 shrink-0 rounded-full"
                :style="{ background: SEVERITY_COLOR[finding.severity] }"
                aria-hidden="true"
              />
              {{ $t(`audit.checks.${finding.checkId}.title`) }}
              <span class="sr-only">
                {{ $t(`audit.severity.${finding.severity}`) }}
              </span>
            </p>
            <div class="mt-1 text-fg-2">
              <AppAuditFindingValue
                :check-id="finding.checkId"
                :value="finding.value"
                :start-url="startUrl"
              />
            </div>
            <p class="mt-1 text-fg-2">
              {{ $t(`audit.checks.${finding.checkId}.fix`) }}
            </p>
          </li>
        </ul>

        <h3 class="mt-6 text-[15px] font-medium text-fg">
          {{ $t("audit.structuredData.title") }}
        </h3>
        <p
          v-if="!structured || structured.blocks === 0"
          class="mt-2 text-sm text-fg-2"
        >
          {{ $t("audit.structuredData.none") }}
        </p>
        <div v-else class="mt-2 space-y-3 text-sm">
          <p class="text-fg-2">
            {{ $t("audit.structuredData.types") }}:
            {{ structured.types.join(", ") || "—" }}
          </p>
          <p v-if="structured.parseErrors" class="text-fg-2">
            {{
              $t("audit.structuredData.invalid", {
                count: structured.parseErrors,
                blocks: structured.blocks,
              })
            }}
          </p>
          <section v-for="entry in structured.features" :key="entry.feature">
            <p class="text-fg">
              {{ $t(`audit.structuredData.features.${entry.feature}`) }}
              <span class="text-fg-2">
                {{
                  $t(
                    "audit.structuredData.items",
                    { count: entry.items },
                    entry.items,
                  )
                }}
              </span>
            </p>
            <ul class="mt-1 space-y-0.5 text-fg-2">
              <li v-for="code in entry.errors" :key="`e-${code}`">
                <span class="sr-only">
                  {{ $t("audit.structuredData.errors") }}:
                </span>
                {{ message(code) }}
              </li>
              <li v-for="code in entry.warnings" :key="`w-${code}`">
                <span class="sr-only">
                  {{ $t("audit.structuredData.warnings") }}:
                </span>
                <span class="text-fg-2">{{ message(code) }}</span>
              </li>
              <li v-if="!entry.errors.length && !entry.warnings.length">
                {{ $t("audit.structuredData.valid") }}
              </li>
            </ul>
          </section>
        </div>

        <h3 class="mt-6 text-[15px] font-medium text-fg">
          {{ $t("audit.panel.facts") }}
        </h3>
        <RhFacts :items="facts" />
      </template>
    </SheetContent>
  </Sheet>
</template>
