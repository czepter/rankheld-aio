<script setup lang="ts">
import type { ComparisonMeasuresResponse } from "~~/shared/types/measures";
import type {
  ComparisonPositionHistoryDto,
  PageComparisonDto,
} from "~~/shared/types/page-comparison";
import { copyTextToClipboard } from "~/utils/copy-to-clipboard";
import { buildAgentText } from "~~/shared/utils/page-comparison-agent-text";

/* More things to do with the shown analysis, behind one button. */
const props = defineProps<{
  projectId: string;
  cmp: PageComparisonDto;
  positions: ComparisonPositionHistoryDto | null;
  /** Loads the whole word list; answers it, or null when it is not there. */
  loadAll: () => Promise<PageComparisonDto["derived"]["terms"] | null>;
  /** The market of the keyword, "Deutschland". */
  market?: string;
}>();

const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const busy = ref(false);

/* The terms are cut at a hundred rows until the whole list is loaded. */
async function allTerms() {
  const { terms } = props.cmp.derived;
  const complete =
    terms.words.length >= terms.totalTerms.words &&
    terms.pairs.length >= terms.totalTerms.pairs;
  if (complete) return terms;
  return (await props.loadAll()) ?? terms;
}

/* The measures made from the gaps; without them the text says "keine". */
async function measures() {
  try {
    const answer = await $fetch<ComparisonMeasuresResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/page-comparisons/${encodeURIComponent(props.cmp.id)}/measures`,
    );
    return answer.measures;
  } catch {
    return {};
  }
}

async function makeText() {
  const [terms, gapMeasures] = await Promise.all([allTerms(), measures()]);
  return buildAgentText(
    {
      cmp: { ...props.cmp, derived: { ...props.cmp.derived, terms } },
      positions: props.positions,
      measures: gapMeasures,
      market: props.market,
      appUrl: window.location.href,
      locale: locale.value,
    },
    t as never,
  );
}

async function copy() {
  if (busy.value) return;
  busy.value = true;
  try {
    await copyTextToClipboard(makeText());
    $toast.success(t("pageComparison.agent.copied"));
  } catch (error) {
    console.error("Failed to copy the comparison for an agent", error);
    $toast.error(t("pageComparison.agent.copyFailed"));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        class="grid size-[34px] cursor-pointer place-items-center rounded-md text-fg-2 hover:bg-btn-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-ring"
        :aria-label="t('pageComparison.agent.menu')"
        :title="t('pageComparison.agent.menu')"
      >
        <Icon name="lucide:ellipsis" class="size-4" aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-48">
      <DropdownMenuItem :disabled="busy" @select="copy">
        {{ t("pageComparison.agent.copy") }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
