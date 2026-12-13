<script setup lang="ts">
/* "neu", "verloren", "defekt", "nofollow", "mehrfach ×3". */
import { backlinkFlagsOf } from "~~/shared/utils/backlink-flags";
import type { BacklinkFlagKey } from "~~/shared/utils/backlink-flags";
import type { BacklinkLinkRow } from "~~/shared/types/backlink-tables";
import type { RhChipTone } from "~/utils/rh-types";

defineProps<{ row: BacklinkLinkRow }>();

const { t } = useI18n();

const TONE: Record<BacklinkFlagKey, RhChipTone> = {
  new: "blue",
  lost: "bad",
  broken: "warn",
  nofollow: "neutral",
  multiple: "neutral",
};
</script>

<template>
  <span class="flex flex-wrap gap-1.5">
    <RhChip
      v-for="flag in backlinkFlagsOf(row)"
      :key="flag.key"
      :tone="TONE[flag.key]"
    >
      {{
        flag.key === "multiple"
          ? t("research.backlinks.table.times", { count: flag.count })
          : t(`research.backlinks.tables.flags.${flag.key}`)
      }}
    </RhChip>
  </span>
</template>
