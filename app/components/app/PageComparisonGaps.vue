<script setup lang="ts">
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { gapAnchor, measureNoteText } from "~/utils/page-comparison-gaps";
import { buildGapRows } from "~/utils/page-comparison-rows-overview";

const props = defineProps<{
  cmp: PageComparisonDto;
  projectId: string;
  ownUrl: string;
  keyword: string;
}>();

const { t, locale } = useI18n();
const rows = computed(() => buildGapRows(props.cmp, t, locale.value));
const cols = computed(() => (props.cmp.pages.length === 3 ? 3 : 2));
const gaps = computed(() => props.cmp.derived.gaps);

/* A gap becomes a note on the keyword and the own page. */
const open = ref(false);
const note = ref("");
const pendingKey = ref<string | null>(null);
const created = ref<string[]>([]);
useReturnFocus(open);

async function createMeasure(index: number) {
  const gap = gaps.value[index];
  if (!gap) return;
  pendingKey.value = gap.key;
  note.value = measureNoteText(gap, t, locale.value);
  await nextTick();
  open.value = true;
}

function onCreated() {
  if (pendingKey.value) created.value = [...created.value, pendingKey.value];
  pendingKey.value = null;
}
</script>

<template>
  <AppPageComparisonCard
    v-if="rows.length > 0"
    id="groesste-abstaende"
    :title="$t('pageComparison.sections.gaps')"
  >
    <AppPageComparisonRow
      v-for="(row, index) in rows"
      :key="row.key"
      :row="{ ...row, sub: undefined }"
      :cols="cols"
    >
      <template #label-action>
        <span class="text-[12.5px] text-fg-3">
          <a :href="`#${gapAnchor(gaps[index]!.area)}`" class="hover:text-fg-2">
            {{ row.sub }}
          </a>
          ·
          <span v-if="created.includes(row.key)">
            {{ $t("pageComparison.gaps.measureCreated") }}
          </span>
          <button
            v-else
            type="button"
            class="rh-link"
            @click="createMeasure(index)"
          >
            {{ $t("pageComparison.gaps.measure") }}
          </button>
        </span>
      </template>
    </AppPageComparisonRow>
    <AppNoteCreateDialog
      v-model:open="open"
      :project-id="projectId"
      :default-keywords="[keyword]"
      :default-pages="[ownUrl]"
      :default-note="note"
      @created="onCreated"
    />
  </AppPageComparisonCard>
</template>
