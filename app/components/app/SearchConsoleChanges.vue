<script setup lang="ts">
/* "Größte Veränderungen": gained and lost clicks, by query or by page. */
import {
  changeRows,
  largestChange,
  type ChangeListRow,
  type ChangeTag,
} from "~/utils/search-console-changes";
import type { SectionState } from "~/utils/section-state";
import type { GscChangesResponse } from "~~/shared/types/gsc-brand";
import type { BrandMatchSpec } from "~~/shared/utils/brand-match";

const props = defineProps<{
  data: GscChangesResponse | null;
  state: SectionState;
  dimension: "query" | "page";
  compare: string;
  /** A country is selected and the period holds nothing for it. */
  emptyCountry: boolean;
  domain: string;
  brandSpec: BrandMatchSpec | null;
  /** Where a row leads; null for a row without a detail page. */
  linkFor: (row: { id: string | null; key: string }) => string | null;
  /** Marks the block as one source's figures next to the other. */
  sourceChip?: string | null;
}>();

const emit = defineEmits<{ dimension: [value: string] }>();

const { t, locale } = useI18n();

const largest = computed(() =>
  largestChange([...(props.data?.gained ?? []), ...(props.data?.lost ?? [])]),
);

const columns = computed(() =>
  (["gained", "lost"] as const).map((side) => ({
    side,
    rows: changeRows(props.data?.[side] ?? [], {
      dimension: props.dimension,
      largest: largest.value,
      domain: props.domain,
      brandSpec: props.brandSpec,
      locale: locale.value,
    }),
  })),
);

const empty = computed(() =>
  columns.value.every((column) => column.rows.length === 0),
);

const heading = (side: "gained" | "lost") =>
  t(`searchConsole.changes.${side}${empty.value ? "Largest" : ""}`);

const TAG_CLASS: Record<ChangeTag, string> = {
  new: "bg-blue/15 text-blue-ink",
  dropped: "bg-red-bg text-red",
  brand: "bg-raised text-fg-2",
};

const tagText: Record<ChangeTag, string> = {
  new: "gscFilters.changeNew",
  dropped: "gscFilters.changeDropped",
  brand: "searchConsole.changes.brandTag",
};

const options = computed(() => [
  { value: "query", label: t("searchConsole.changes.queries") },
  { value: "page", label: t("searchConsole.changes.pages") },
]);

const NuxtLink = resolveComponent("NuxtLink");
const to = (row: ChangeListRow) => props.linkFor(row);
</script>

<template>
  <section class="min-w-0">
    <div class="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <h2 class="text-[17px] font-medium text-fg">
        {{ $t("searchConsole.changes.title") }}
      </h2>
      <RhChip v-if="sourceChip">{{ sourceChip }}</RhChip>
      <span v-if="state === 'ready' && !empty" class="text-[14px] text-fg-3">
        {{
          $t(
            compare === "year"
              ? "searchConsole.changes.againstYear"
              : "searchConsole.changes.againstPrevious",
          )
        }}
      </span>
      <RhSegmented
        class="max-md:flex max-md:w-full max-md:[&>button]:flex-1 max-md:[&>button]:justify-center md:ml-auto"
        :model-value="dimension"
        :options="options"
        :label="$t('searchConsole.changes.by')"
        @update:model-value="emit('dimension', $event)"
      />
    </div>

    <p v-if="state === 'loading'" class="mt-4 text-sm text-fg-2">
      {{ $t("chances.loading") }}
    </p>
    <p v-else-if="state === 'failed'" class="mt-4 text-sm text-fg-2">
      {{ $t("chances.failed") }}
    </p>
    <div v-else class="mt-4 grid gap-x-14 gap-y-8 xl:grid-cols-2">
      <div v-for="column in columns" :key="column.side" class="min-w-0">
        <h3 class="text-[17px] font-medium text-fg">
          {{ heading(column.side) }}
        </h3>
        <div v-if="!column.rows.length" class="py-5 text-sm">
          <p class="text-[15px] font-medium text-fg">
            {{ $t("searchConsole.changes.none") }}
          </p>
          <p v-if="emptyCountry" class="mt-1.5 text-fg-2">
            {{ $t("searchConsole.changes.noCountryClicks") }}
          </p>
        </div>
        <ul v-else class="mt-1.5 divide-y divide-line-soft">
          <li v-for="row in column.rows" :key="row.key">
            <component
              :is="to(row) ? NuxtLink : 'div'"
              :to="to(row) ?? undefined"
              class="group flex items-center gap-4 py-3.5 no-underline"
            >
              <span class="min-w-0 flex-1">
                <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span
                    class="min-w-0 break-words text-fg decoration-dash underline-offset-[3px]"
                    :class="[
                      dimension === 'page'
                        ? 'font-mono text-sm break-all'
                        : 'text-[15px]',
                      to(row) ? 'group-hover:underline' : '',
                    ]"
                    >{{ row.name }}</span
                  >
                  <span
                    v-for="tag in row.tags"
                    :key="tag"
                    class="rounded-[5px] px-1.5 text-[12px] leading-5"
                    :class="TAG_CLASS[tag]"
                    >{{ $t(tagText[tag]) }}</span
                  >
                </span>
                <span class="mt-0.5 block text-[13.5px] text-fg-2">
                  {{
                    $t("searchConsole.changes.clicks", {
                      before: row.clicks[0],
                      now: row.clicks[1],
                    })
                  }}
                  <span class="mx-1" aria-hidden="true">·</span>
                  {{
                    $t("searchConsole.changes.position", {
                      before: row.position[0],
                      now: row.position[1],
                    })
                  }}
                </span>
              </span>
              <span class="hidden w-[104px] shrink-0 sm:block">
                <RhMeter
                  :pct="row.pct"
                  :color="column.side === 'gained' ? 'blue' : 'orange'"
                />
              </span>
              <span
                class="min-w-12 shrink-0 text-right text-[15px] whitespace-nowrap tabular-nums"
                :class="column.side === 'gained' ? 'text-green' : 'text-red'"
                >{{ row.value }}</span
              >
            </component>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>
