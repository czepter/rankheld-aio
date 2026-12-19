<script setup lang="ts">
import {
  countByCategory,
  type MergedFinding,
} from "~~/shared/utils/lighthouse";
import { LIGHTHOUSE_CATEGORIES } from "~~/shared/types/lighthouse";

/* The stored findings of both devices as JSON, all or one category. */
const props = defineProps<{
  /** The page's Lighthouse export route. */
  exportUrl: string;
  findings: MergedFinding[];
  /** Small button, for beside the findings on narrow screens. */
  label?: string;
}>();

const counts = computed(() => countByCategory(props.findings));

const href = (category?: string) =>
  `${props.exportUrl}?device=both${category ? `&category=${category}` : ""}`;

const items = computed(() => [
  { key: "all", category: undefined, count: props.findings.length },
  ...LIGHTHOUSE_CATEGORIES.map((category) => ({
    key: category as string,
    category: category as string | undefined,
    count: counts.value[category],
  })),
]);
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <RhButton variant="secondary">
        <Icon name="lucide:download" class="size-4" aria-hidden="true" />
        {{ label ?? $t("lighthouse.export") }}
      </RhButton>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-[260px]">
      <DropdownMenuLabel class="text-[12.5px] font-normal text-fg-2">
        {{ $t("lighthouse.exportCaption") }}
      </DropdownMenuLabel>
      <template v-for="item in items" :key="item.key">
        <DropdownMenuItem v-if="item.count === 0" disabled class="gap-4">
          <span class="flex-1">
            {{
              item.category
                ? $t("lighthouse.exportOnly", {
                    category: $t(`lighthouse.categories.${item.category}`),
                  })
                : $t("lighthouse.exportAll")
            }}
          </span>
          <span class="text-fg-3">{{ $t("lighthouse.exportNone") }}</span>
        </DropdownMenuItem>
        <DropdownMenuItem v-else as-child class="gap-4">
          <a :href="href(item.category)" download>
            <span class="flex-1">
              {{
                item.category
                  ? $t("lighthouse.exportOnly", {
                      category: $t(`lighthouse.categories.${item.category}`),
                    })
                  : $t("lighthouse.exportAll")
              }}
            </span>
            <span class="text-fg-3 tabular-nums">{{ item.count }}</span>
          </a>
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
