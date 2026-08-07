<script setup lang="ts">
import type {
  SerpFeatureFlag,
  SerpFeatureItem,
} from "~~/shared/types/serp-rankings";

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
  <div class="min-w-0 flex-1 space-y-1">
    <div class="flex flex-wrap items-center gap-2">
      <AppSerpFeatureBadge
        :feature="type"
        :ownership="ownership ?? 'present'"
      />
      <span v-if="ownershipLabel" class="text-[11px] text-muted-foreground">{{
        ownershipLabel
      }}</span>
      <span v-if="itemCount > 1" class="text-[11px] text-muted-foreground">{{
        t("serp.detail.snapshot.featureBlock.itemCount", { count: itemCount })
      }}</span>
    </div>
    <div v-if="type === 'ai_overview'" class="flex flex-wrap gap-1.5">
      <span
        v-for="(item, index) in props.items"
        :key="index"
        class="max-w-[12rem] truncate rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground"
        :title="item.title ?? undefined"
        >{{ item.domain || item.title }}</span
      >
    </div>
    <ul v-else class="space-y-0.5">
      <li
        v-for="(item, index) in props.items"
        :key="index"
        class="truncate text-xs"
      >
        <span class="font-medium text-foreground">{{
          item.title || item.domain || item.cid
        }}</span>
        <span
          v-if="item.title && item.domain"
          class="ml-1 text-muted-foreground"
          >{{ item.domain }}</span
        >
        <span v-if="item.rating" class="ml-1 text-muted-foreground"
          >★ {{ item.rating.value.toFixed(1) }} ({{
            item.rating.votesCount
          }})</span
        >
      </li>
    </ul>
  </div>
</template>
