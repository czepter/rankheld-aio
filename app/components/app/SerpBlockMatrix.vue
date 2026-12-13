<script setup lang="ts">
import type { SerpBlockOverview } from "~~/shared/types/serp-blocks";
import {
  SERP_BLOCKS,
  type SerpBlock,
  type SerpBlockState,
} from "~~/shared/utils/serp-blocks";

/* Keyword × SERP block. The rows are the keyword list's filtered rows, so its
   filters apply here too. */
const props = defineProps<{
  projectId: string;
  keywords: Array<{
    id: string;
    keyword: string;
    isNew: boolean;
    position: number | null;
    href: string;
  }>;
}>();

/** "all" or one block; kept in the URL by the page. */
const block = defineModel<string>("block", { required: true });

const { t } = useI18n();
/* A link from the overview carries its period; keep measuring the same one. */
const route = useRoute();
const period = computed(() => {
  const query = new URLSearchParams();
  for (const name of ["startDate", "endDate", "compare"]) {
    const value = route.query[name];
    if (typeof value === "string") query.set(name, value);
  }
  return query.toString();
});
const request = useSectionResource<SerpBlockOverview>(
  props.projectId,
  "serp-blocks",
  period,
);

const show = ref<"all" | "in" | "out">("all");

const statesById = computed(
  () =>
    new Map(
      (request.data.value?.keywords ?? []).map((row) => [row.id, row.states]),
    ),
);
const columns = computed(() =>
  SERP_BLOCKS.filter((name) =>
    (request.data.value?.keywords ?? []).some(
      (row) => row.states[name] !== "none",
    ),
  ),
);
const selected = computed(
  () => columns.value.find((name) => name === block.value) ?? null,
);

const stateOf = (id: string, name: SerpBlock): SerpBlockState =>
  statesById.value.get(id)?.[name] ?? "unknown";

const rows = computed(() => {
  const name = selected.value;
  if (!name) return props.keywords;
  return props.keywords.filter((row) => {
    const state = stateOf(row.id, name);
    return show.value === "all" ? state !== "none" : state === show.value;
  });
});

/* Counted over the rows on screen, so the header matches what is listed. */
const totals = computed(() =>
  Object.fromEntries(
    columns.value.map((name) => {
      const states = rows.value.map((row) => stateOf(row.id, name));
      return [
        name,
        {
          own: states.filter((state) => state === "in").length,
          shown: states.filter((state) => state !== "none").length,
        },
      ];
    }),
  ),
);

const blockOptions = computed(() => [
  { value: "all", label: t("serpBlocks.filter.allBlocks") },
  ...columns.value.map((name) => ({
    value: name,
    label: t(`serpBlocks.name.${name}`),
  })),
]);
const showOptions = computed(() =>
  (["all", "in", "out"] as const).map((value) => ({
    value,
    label: t(`serpBlocks.filter.show.${value}`),
  })),
);

const STATES: SerpBlockState[] = ["in", "out", "none", "unknown"];
</script>

<template>
  <div class="space-y-3.5">
    <div class="flex flex-wrap items-center gap-2">
      <AppPrototypeSelectFilter
        v-model="block"
        :label="$t('serpBlocks.filter.block')"
        :options="blockOptions"
      />
      <AppPrototypeSelectFilter
        v-if="selected"
        v-model="show"
        :label="$t('serpBlocks.filter.showLabel')"
        :options="showOptions"
      />
      <ul class="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-fg-2">
        <li
          v-for="state in STATES"
          :key="state"
          class="flex items-center gap-1.5"
        >
          <AppSerpBlockMark :state="state" aria-hidden="true" />
          {{ $t(`serpBlocks.state.${state}`) }}
        </li>
      </ul>
    </div>

    <AppDetailState
      v-if="request.status.value === 'error'"
      kind="error"
      @retry="request.refresh()"
    />
    <AppDetailState v-else-if="!request.data.value" kind="loading" />
    <p v-else-if="columns.length === 0" class="text-sm text-fg-2">
      {{ $t("serpBlocks.empty") }}
    </p>
    <div
      v-else
      class="overflow-x-auto rounded-xl bg-card px-2 py-1 shadow-card"
    >
      <table class="rh-table w-full min-w-[46rem]" data-serp-block-matrix>
        <thead>
          <tr>
            <th>{{ $t("serp.keywordsPage.columns.keyword") }}</th>
            <th class="text-right">
              {{ $t("serp.keywordsPage.columns.position") }}
            </th>
            <th v-for="name in columns" :key="name" class="!text-center">
              {{ $t(`serpBlocks.name.${name}`) }}
              <span class="block font-normal text-fg-3 tabular-nums">
                {{ totals[name]!.own }} / {{ totals[name]!.shown }}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>
              <span class="flex items-center gap-2">
                <NuxtLink :to="row.href" class="rh-link">
                  {{ row.keyword }}
                </NuxtLink>
                <AppNewBadge v-if="row.isNew" />
              </span>
            </td>
            <td class="text-right tabular-nums">{{ row.position ?? "–" }}</td>
            <td v-for="name in columns" :key="name" class="!text-center">
              <AppSerpBlockMark :state="stateOf(row.id, name)" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
