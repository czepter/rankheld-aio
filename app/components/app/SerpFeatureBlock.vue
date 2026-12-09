<script setup lang="ts">
import type {
  SerpFeatureFlag,
  SerpFeatureItem,
} from "~~/shared/types/serp-rankings";
import { serpFeatureLabel } from "~/utils/serp-feature-labels";

const props = defineProps<{
  type: SerpFeatureFlag;
  items: SerpFeatureItem[];
  ownership: "owned" | "present" | undefined;
  /** The list's own-domain matcher; only compare_sites marks single entries. */
  isOwnDomain: (domain: string | null | undefined) => boolean;
  /** Whether an item's source is the project (domain or own profile). Defaults to the domain check. */
  isOwnItem?: (item: SerpFeatureItem) => boolean;
  /** Opens the block from outside, e.g. from the local pack status line. */
  open?: boolean;
}>();

const { t } = useI18n();

const itemCount = computed(() => props.items.length);

const isOpen = ref(props.open ?? false);
watch(
  () => props.open,
  (value) => {
    if (value) isOpen.value = true;
  },
);

/* Questions are stored one per entry; older rows have no question text. */
const questions = computed(() =>
  props.type === "people_also_ask"
    ? props.items.filter((item) => Boolean(item.question))
    : [],
);
const answeredCount = computed(
  () =>
    questions.value.filter((item) =>
      (props.isOwnItem ?? ((entry) => props.isOwnDomain(entry.domain)))(item),
    ).length,
);
const answeredLabel = computed(() => {
  if (answeredCount.value === 0)
    return t("serp.detail.snapshot.featureBlock.answeredNone");
  if (answeredCount.value === 1)
    return t("serp.detail.snapshot.featureBlock.answeredOne");
  return t("serp.detail.snapshot.featureBlock.answeredMany", {
    count: answeredCount.value,
  });
});

// ai_overview items are citations the model pulled in, not a listing the
// own domain competes to rank inside — the ownership copy reflects that
// distinction ("cited" vs "listed") without spelling out why.
const notPresentKey = computed(() =>
  props.type === "ai_overview"
    ? "serp.detail.snapshot.featureBlock.notCited"
    : "serp.detail.snapshot.featureBlock.notListed",
);

const ownershipLabel = computed(() => {
  if (props.ownership === "owned")
    return t("serp.detail.snapshot.featureBlock.owned");
  if (props.ownership === "present") return t(notPresentKey.value);
  return null;
});
</script>

<template>
  <details
    :open="isOpen"
    class="min-w-0 rounded-md border border-dashed border-dash px-3 py-2 text-[13.5px] text-fg-2"
  >
    <summary class="cursor-pointer" @click.prevent="isOpen = !isOpen">
      <b class="font-medium text-fg">{{ serpFeatureLabel(t, type) }}</b>
      <template v-if="questions.length > 0">
        ·
        {{
          t(
            "serp.detail.snapshot.featureBlock.questions",
            { count: questions.length },
            questions.length,
          )
        }}
        · {{ answeredLabel }}
      </template>
      <template v-else-if="itemCount > 1">
        ·
        {{
          t(
            "serp.detail.snapshot.featureBlock.itemCount",
            { count: itemCount },
            itemCount,
          )
        }}
      </template>
      <template v-if="ownershipLabel && questions.length === 0">
        · {{ ownershipLabel }}
      </template>
    </summary>
    <div v-if="type === 'ai_overview'" class="mt-2 flex flex-wrap gap-1.5">
      <RhChip
        v-for="(item, index) in props.items"
        :key="index"
        class="max-w-[12rem]"
        :title="item.title ?? undefined"
      >
        <span class="truncate">{{ item.domain || item.title }}</span>
      </RhChip>
    </div>
    <template v-else-if="type === 'compare_sites'">
      <p class="mt-2 text-xs font-semibold text-fg">
        {{ t("serp.features.compareSites") }}
      </p>
      <ul class="space-y-0.5">
        <li
          v-for="(item, index) in props.items"
          :key="index"
          class="flex min-w-0 items-center gap-2 rounded-sm px-1 py-0.5 text-xs"
          :class="props.isOwnDomain(item.domain) ? 'bg-blue/10' : ''"
        >
          <span class="w-5 shrink-0 tabular-nums text-fg-2">{{
            item.rank
          }}</span>
          <!-- Stacked on narrow screens so title and domain each get the full
               width and neither can squeeze the other out. -->
          <div
            class="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-1.5"
          >
            <span
              class="min-w-0 truncate font-medium text-fg"
              :title="item.title ?? undefined"
              >{{ item.title }}</span
            >
            <span
              v-if="item.domain"
              class="min-w-0 truncate text-fg-2"
              :title="item.domain"
              >{{ item.domain }}</span
            >
          </div>
          <span
            v-if="props.isOwnDomain(item.domain)"
            class="shrink-0 rounded-full bg-blue/15 px-2 py-0.5 text-[11px] font-medium text-blue-ink"
            >{{ t("serp.detail.ownDomainTag") }}</span
          >
        </li>
      </ul>
    </template>
    <ul v-else class="mt-2 space-y-1">
      <li
        v-for="(item, index) in props.items"
        :key="index"
        class="[overflow-wrap:anywhere]"
      >
        <span class="text-fg">{{
          item.question || item.title || item.domain || item.cid
        }}</span>
        <span
          v-if="(item.question || item.title) && item.domain"
          class="ml-1 text-fg-3"
          >{{
          item.domain
        }}</span>
        <span v-if="item.rating" class="ml-1 text-fg-3"
          >★ {{ item.rating.value.toFixed(1) }} ({{
            item.rating.votesCount
          }})</span
        >
      </li>
    </ul>
  </details>
</template>
