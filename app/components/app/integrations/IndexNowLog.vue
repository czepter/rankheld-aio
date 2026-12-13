<script setup lang="ts">
import { formatCount, formatWhen } from "~/utils/analytics-ui";
import type { listSubmissions } from "~~/server/services/indexnow/key";

/** The submissions of the last twelve months, newest first. */
const props = defineProps<{ projectId: string; reload: number }>();

type Page = Awaited<ReturnType<typeof listSubmissions>>;
type Entry = Page["items"][number];

const { t, locale } = useI18n();

const size = ref("7");
const page = ref(1);
const data = ref<Page | null>(null);
const failed = ref(false);
const open = ref(new Set<string>());

async function load() {
  failed.value = false;
  try {
    data.value = await $fetch<Page>(
      `/api/projects/${encodeURIComponent(props.projectId)}/indexnow/submissions`,
      {
        query: {
          limit: Number(size.value),
          offset: (page.value - 1) * Number(size.value),
        },
      },
    );
  } catch {
    failed.value = true;
  }
}

onMounted(load);
watch(page, load);
watch(size, () => {
  if (page.value === 1) void load();
  else page.value = 1;
});
watch(
  () => props.reload,
  () => {
    if (page.value === 1) void load();
    else page.value = 1;
  },
);

const items = computed(() => data.value?.items ?? []);
const pages = computed(() =>
  Math.max(1, Math.ceil((data.value?.total ?? 0) / Number(size.value))),
);
const range = computed(() => {
  const from = (page.value - 1) * Number(size.value);
  return t("indexnow.ui.range", {
    from: from + 1,
    to: from + items.value.length,
    total: formatCount(data.value?.total ?? 0, locale.value),
  });
});

const hasDetails = (entry: Entry) =>
  entry.deferredCount > 0 || entry.skippedCount > 0 || !!entry.error;

function toggle(id: string) {
  const next = new Set(open.value);
  if (!next.delete(id)) next.add(id);
  open.value = next;
}

const tone = (result: Entry["result"]) =>
  result === "accepted" ? "ok" : result === "skipped" ? "neutral" : "bad";
</script>

<template>
  <section data-indexnow-log>
    <div class="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h3 class="text-[17px] font-medium text-fg">
        {{ t("indexnow.ui.log") }}
      </h3>
      <span v-if="data && data.total > 0" class="text-[14.5px] text-fg-2">
        {{
          t("indexnow.ui.logCount", {
            count: formatCount(data.total, locale),
          })
        }}
      </span>
    </div>

    <RhCard v-if="failed">
      <p class="text-sm text-destructive" role="alert">
        {{ t("indexnow.ui.logFailed") }}
      </p>
      <Button variant="outline" size="sm" class="mt-3" @click="load">
        {{ t("analyticsUi.common.retry") }}
      </Button>
    </RhCard>
    <RhCard v-else-if="!data">
      <p class="text-sm text-fg-2">{{ t("analyticsUi.common.loading") }}</p>
    </RhCard>
    <RhCard v-else-if="data.total === 0">
      <p class="text-sm text-fg-2">{{ t("indexnow.ui.logEmpty") }}</p>
    </RhCard>
    <div v-else class="overflow-hidden rounded-xl bg-card shadow-card">
      <div class="overflow-x-auto">
        <table class="rh-table w-full">
          <thead>
            <tr>
              <th>{{ t("indexnow.ui.time") }}</th>
              <th>{{ t("indexnow.ui.source") }}</th>
              <th class="text-right">{{ t("indexnow.ui.urls") }}</th>
              <th class="text-right">{{ t("indexnow.ui.skippedColumn") }}</th>
              <th class="text-right">{{ t("indexnow.ui.status") }}</th>
              <th>{{ t("indexnow.ui.result") }}</th>
              <th>
                <span class="sr-only">{{ t("indexnow.ui.details") }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <template v-for="entry in items" :key="entry.id">
              <tr>
                <td class="whitespace-nowrap">
                  {{ formatWhen(t, entry.createdAt, locale) }}
                </td>
                <td>{{ t(`indexnow.source.${entry.source}`) }}</td>
                <td class="text-right tabular-nums">
                  {{ formatCount(entry.urlCount, locale) }}
                </td>
                <td class="text-right tabular-nums">
                  {{ formatCount(entry.skippedCount, locale) }}
                </td>
                <td class="text-right tabular-nums">
                  {{ entry.responseStatus ?? "—" }}
                </td>
                <td>
                  <span class="flex flex-wrap items-center gap-1.5">
                    <RhChip :tone="tone(entry.result)">
                      {{ t(`indexnow.result.${entry.result}`) }}
                    </RhChip>
                    <RhChip
                      v-if="entry.error === 'too_many_requests'"
                      tone="warn"
                    >
                      {{ t("indexnow.ui.tooManyShort") }}
                    </RhChip>
                    <RhChip v-if="entry.fallbackUsed">
                      {{ t("indexnow.ui.viaFallback") }}
                    </RhChip>
                  </span>
                </td>
                <td class="text-right">
                  <button
                    v-if="hasDetails(entry)"
                    type="button"
                    class="grid size-7 cursor-pointer place-items-center rounded-md text-fg-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-ring"
                    :aria-label="t('indexnow.ui.details')"
                    :aria-expanded="open.has(entry.id)"
                    @click="toggle(entry.id)"
                  >
                    <Icon
                      :name="
                        open.has(entry.id)
                          ? 'lucide:chevron-down'
                          : 'lucide:chevron-right'
                      "
                      class="size-4"
                      aria-hidden="true"
                    />
                  </button>
                </td>
              </tr>
              <tr v-if="open.has(entry.id)">
                <td colspan="7" class="space-y-2 text-sm text-fg-2">
                  <p v-if="entry.deferredCount > 0">
                    {{
                      t("indexnow.ui.deferred", {
                        sent: formatCount(entry.urlCount, locale),
                        deferred: formatCount(entry.deferredCount, locale),
                        cap: formatCount(entry.dailyCap, locale),
                      })
                    }}
                  </p>
                  <p v-if="entry.error">
                    {{ t(`indexnow.error.${entry.error}`) }}
                  </p>
                  <ul v-if="entry.skipped?.length" class="space-y-1">
                    <li
                      v-for="skipped in entry.skipped"
                      :key="skipped.url"
                      class="flex flex-wrap justify-between gap-x-4"
                    >
                      <span
                        class="font-mono text-[13px] [overflow-wrap:anywhere]"
                      >
                        {{ skipped.url }}
                      </span>
                      <span>
                        {{ t(`indexnow.ui.skippedReason.${skipped.reason}`) }}
                      </span>
                    </li>
                  </ul>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div
        class="flex flex-wrap items-center gap-3 border-t border-line pr-3.5"
      >
        <RhPager
          v-model:page="page"
          class="flex-1 border-t-0"
          :range-text="range"
          :pages="pages"
          :label="t('indexnow.ui.pager')"
          :previous-label="t('indexnow.ui.previous')"
          :next-label="t('indexnow.ui.next')"
        />
        <Select v-model="size">
          <SelectTrigger class="w-auto" :aria-label="t('indexnow.ui.pager')">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="count in ['7', '20', '50']"
              :key="count"
              :value="count"
            >
              {{ t("indexnow.ui.perPage", { count }) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  </section>
</template>
