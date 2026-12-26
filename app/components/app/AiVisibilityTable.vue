<script setup lang="ts">
/*
 * One row per question, one column per AI search. On a phone every row is a
 * card and every cell names its AI search, since the header is gone there.
 */
import {
  focusFirst,
  type FocusRef,
  type ResultRow,
} from "~/utils/ai-visibility";
import type { AiVisibilityQuestionDto } from "~~/shared/types/ai-visibility";

const props = defineProps<{
  projectId: string;
  rows: ResultRow<AiVisibilityQuestionDto>[];
  engines: string[];
  /** Of those, the ones waiting for the cost confirmation. */
  pending?: string[];
  /** The weekly check is switched off: nothing has a next run. */
  off?: boolean;
  nextRun: string;
  /** The week of the latest run; an older result says from when it is. */
  latestPeriod: string | null;
  activeNow: number;
  maxActive: number;
}>();
defineEmits<{
  edit: [question: AiVisibilityQuestionDto];
  pause: [question: AiVisibilityQuestionDto];
  remove: [question: AiVisibilityQuestionDto];
  resumed: [question: AiVisibilityQuestionDto];
}>();

const { t } = useI18n();
const localePath = useLocalePath();
const { can } = useProjectCapabilities(() => props.projectId);

const detailPath = (cuid: string) =>
  localePath(
    `/project/${props.projectId}/ai-visibility/${encodeURIComponent(cuid)}`,
  );

/* "Stand 14.12." for an answer older than the latest run, or a paused one. */
const asOf = (
  row: ResultRow<AiVisibilityQuestionDto>,
  engine: string,
): string | null => {
  const result = row.cells[engine];
  if (!result || result.state === "pending") return null;
  if (row.question.state === "paused") return result.date;
  return props.latestPeriod && result.periodStart < props.latestPeriod
    ? result.date
    : null;
};

const canWrite = computed(() => can("project.write"));

/*
 * The keyboard after an action on a question (RANKH-133 3): its menu, or its
 * link where there is no menu. Moving a row, as pausing does, drops the focus
 * the browser had in it, so the page sends it back here after the update.
 */
const menus = new Map<string, FocusRef>();
const links = new Map<string, FocusRef>();
const keep = (into: Map<string, FocusRef>, cuid: string, element: unknown) => {
  if (element) into.set(cuid, element as FocusRef);
  else into.delete(cuid);
};
function focusQuestion(cuid: string): boolean {
  return focusFirst(menus.get(cuid), links.get(cuid));
}
defineExpose({ focusQuestion });
</script>

<template>
  <div
    class="rounded-xl bg-card px-2 py-1 shadow-card max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none"
  >
    <table class="w-full text-sm text-fg max-sm:block">
      <thead class="max-sm:sr-only">
        <tr class="border-b border-line text-left text-[13px] text-fg-2">
          <th scope="col" class="w-[34%] px-3.5 py-3 font-normal">
            {{ t("aiVisibility.table.question") }}
          </th>
          <th
            v-for="engine in engines"
            :key="engine"
            scope="col"
            class="px-3.5 py-3 font-normal"
          >
            {{ t(`aiVisibility.engines.${engine}`) }}
          </th>
          <th scope="col" class="w-[50px] px-1.5 py-3">
            <span class="sr-only">{{ t("aiVisibility.table.actions") }}</span>
          </th>
        </tr>
      </thead>
      <tbody class="max-sm:block max-sm:space-y-3">
        <tr
          v-for="row in rows"
          :key="row.question.cuid"
          class="border-b border-line-soft align-top last:border-b-0 max-sm:relative max-sm:block max-sm:rounded-xl max-sm:border-0 max-sm:bg-card max-sm:px-4 max-sm:py-3.5 max-sm:shadow-card"
          :data-question="row.question.cuid"
        >
          <th
            scope="row"
            class="px-3.5 py-3.5 text-left text-[15px] font-normal max-sm:block max-sm:px-0 max-sm:pt-0 max-sm:pr-11 max-sm:pb-3"
          >
            <NuxtLink
              :ref="(element) => keep(links, row.question.cuid, element)"
              :to="detailPath(row.question.cuid)"
              class="break-words text-fg underline decoration-muted underline-offset-[3px] hover:decoration-fg"
            >
              {{ row.question.text }}
            </NuxtLink>
            <div v-if="row.question.state === 'paused'" class="mt-2 space-y-2">
              <RhChip>{{ t("aiVisibility.table.paused") }}</RhChip>
              <AppAiVisibilityResume
                :project-id="projectId"
                :question="row.question"
                :active-now="activeNow"
                :max-active="maxActive"
                @resumed="$emit('resumed', $event)"
              />
            </div>
          </th>
          <td
            v-for="engine in engines"
            :key="engine"
            class="px-3.5 py-3.5 max-sm:grid max-sm:grid-cols-[84px_minmax(0,1fr)] max-sm:gap-2 max-sm:border-b max-sm:border-line-soft max-sm:px-0 max-sm:py-2.5 max-sm:last-of-type:border-b-0"
          >
            <span class="hidden text-[13.5px] text-fg-2 max-sm:block">{{
              t(`aiVisibility.engines.${engine}`)
            }}</span>
            <AppAiVisibilityResult
              :result="row.cells[engine] ?? null"
              :next-run="nextRun"
              :as-of="asOf(row, engine)"
              :waiting="pending?.includes(engine)"
              :idle="off || row.question.state === 'paused'"
            />
          </td>
          <td
            class="px-1.5 py-2 max-sm:absolute max-sm:top-1 max-sm:right-1 max-sm:p-0"
          >
            <DropdownMenu v-if="canWrite">
              <DropdownMenuTrigger as-child>
                <button
                  :ref="(element) => keep(menus, row.question.cuid, element)"
                  type="button"
                  class="grid size-[34px] cursor-pointer place-items-center rounded-md text-fg-2 hover:bg-btn-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-ring max-sm:size-11"
                  :aria-label="
                    t('aiVisibility.table.actionsFor', {
                      question: row.question.text,
                    })
                  "
                >
                  <Icon
                    name="lucide:ellipsis"
                    class="size-4"
                    aria-hidden="true"
                  />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="min-w-44">
                <DropdownMenuItem @select="$emit('edit', row.question)">
                  {{ t("aiVisibility.actions.edit") }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="row.question.state === 'active'"
                  @select="$emit('pause', row.question)"
                >
                  {{ t("aiVisibility.actions.pause") }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  class="text-red focus:text-red"
                  @select="$emit('remove', row.question)"
                >
                  {{ t("aiVisibility.actions.delete") }}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
