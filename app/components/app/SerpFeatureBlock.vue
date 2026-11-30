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
}>();

const { t } = useI18n();

const itemCount = computed(() => props.items.length);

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
    class="min-w-0 rounded-md border border-dashed border-dash px-3 py-2 text-[13.5px] text-fg-2"
  >
    <summary class="cursor-pointer">
      <b class="font-medium text-fg">{{ serpFeatureLabel(t, type) }}</b>
      <template v-if="itemCount > 1">
        ·
        {{
          t(
            "serp.detail.snapshot.featureBlock.itemCount",
            { count: itemCount },
            itemCount,
          )
        }}
      </template>
      <template v-if="ownershipLabel"> · {{ ownershipLabel }} </template>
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
    <ul v-else class="mt-2 space-y-1">
      <li
        v-for="(item, index) in props.items"
        :key="index"
        class="[overflow-wrap:anywhere]"
      >
        <span class="text-fg">{{ item.title || item.domain || item.cid }}</span>
        <span v-if="item.title && item.domain" class="ml-1 text-fg-3">{{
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
