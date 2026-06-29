<script setup lang="ts">
import {
  displayUrl,
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "~/utils/prototype-format";

type DailyDetailsFilters = {
  compare?: string;
  country?: string;
  endDate?: string;
  startDate?: string;
};

type DailyDetailsSummary = {
  clicks: number;
  clicksDelta7d: number;
  impressions: number;
  impressionsDelta7d: number;
  ctr: number;
  position: number | null;
};

type DailyDetailsRow = {
  query: string;
  pageId: number | null;
  pageUrl: string | null;
  clicks: number;
  clicksDelta7d: number;
  impressions: number;
  impressionsDelta7d: number;
  ctr: number;
  position: number | null;
  isAnonymized: boolean;
};

type DailyDetailsResponse = {
  date: string;
  rows: DailyDetailsRow[];
  summary: DailyDetailsSummary;
};

const props = defineProps<{
  date: string;
  filters: DailyDetailsFilters;
  projectId: string;
}>();

const emit = defineEmits<{
  annotate: [date: string];
  close: [];
}>();

const details = ref<DailyDetailsResponse | null>(null);
const pending = ref(false);
const errorText = ref("");

const dateFormatter = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "full",
});
const decimalFormatter = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 2,
});

const formattedDate = computed(() => {
  const date = new Date(`${props.date}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? props.date : dateFormatter.format(date);
});

const detailsPath = computed(() => {
  const query = new URLSearchParams({ date: props.date });

  for (const [key, value] of Object.entries(props.filters)) {
    if (value) query.set(key, value);
  }

  return `/api/projects/${encodeURIComponent(
    props.projectId,
  )}/performance/daily-details?${query.toString()}`;
});

const formatSignedNumber = (value: number) => {
  if (value === 0) return "0";
  const formatted = decimalFormatter.format(value);
  return value > 0 ? `+${formatted}` : formatted;
};

const deltaClass = (value: number) => {
  if (value > 0) return "text-emerald-600 dark:text-emerald-400";
  if (value < 0) return "text-destructive";
  return "text-muted-foreground";
};

const formatCtr = (value: number) => formatPct(value * 100);

async function loadDetails() {
  if (!props.date) return;

  pending.value = true;
  errorText.value = "";
  try {
    details.value = await $fetch<DailyDetailsResponse>(detailsPath.value);
  } catch (error) {
    console.error("Failed to load daily performance details", error);
    details.value = null;
    errorText.value = "Daily Details konnten nicht geladen werden.";
  } finally {
    pending.value = false;
  }
}

watch(
  () => [props.date, detailsPath.value],
  () => {
    void loadDetails();
  },
  { immediate: true },
);
</script>

<template>
  <aside
    class="fixed inset-y-0 right-0 z-40 flex w-full max-w-[520px] flex-col border-l border-border bg-background shadow-2xl"
    aria-label="Daily Details"
  >
    <div
      class="flex items-start justify-between gap-4 border-b border-border px-5 py-4"
    >
      <div>
        <h2 class="text-sm font-semibold">Daily Details</h2>
        <p class="mt-1 text-xs text-muted-foreground">{{ formattedDate }}</p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="size-8"
        aria-label="Daily Details schließen"
        @click="emit('close')"
      >
        <Icon name="lucide:x" class="size-4" aria-hidden="true" />
      </Button>
    </div>

    <div class="min-h-0 flex-1 overflow-auto px-5 py-4">
      <div v-if="pending" class="text-sm text-muted-foreground">
        Daily Details werden geladen...
      </div>
      <div v-else-if="errorText" class="text-sm text-destructive">
        {{ errorText }}
      </div>
      <template v-else-if="details">
        <div
          class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border"
        >
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatInt(details.summary.clicks) }}
            </div>
            <div class="text-xs text-muted-foreground">Klicks</div>
            <div
              :class="[
                'mt-1 text-xs font-medium',
                deltaClass(details.summary.clicksDelta7d),
              ]"
            >
              {{ formatSignedNumber(details.summary.clicksDelta7d) }} vs 7T
            </div>
          </div>
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatInt(details.summary.impressions) }}
            </div>
            <div class="text-xs text-muted-foreground">Impressionen</div>
            <div
              :class="[
                'mt-1 text-xs font-medium',
                deltaClass(details.summary.impressionsDelta7d),
              ]"
            >
              {{ formatSignedNumber(details.summary.impressionsDelta7d) }} vs 7T
            </div>
          </div>
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatCtr(details.summary.ctr) }}
            </div>
            <div class="text-xs text-muted-foreground">CTR</div>
          </div>
          <div class="bg-card px-3 py-2.5">
            <div class="text-xl font-semibold">
              {{ formatOptionalPosition(details.summary.position) }}
            </div>
            <div class="text-xs text-muted-foreground">Position</div>
          </div>
        </div>

        <div class="mt-5">
          <div class="mb-2 flex items-center justify-between gap-3">
            <h3 class="text-sm font-semibold">Treiber an diesem Tag</h3>
            <span class="text-[11px] text-muted-foreground">
              Sortiert nach Klicks und Impr. Delta
            </span>
          </div>
          <div class="overflow-hidden rounded-md border border-border">
            <table class="w-full text-sm">
              <thead>
                <tr
                  class="border-b border-border bg-secondary/30 text-[11px] uppercase text-muted-foreground"
                >
                  <th class="px-3 py-2 text-left font-medium">Query / Seite</th>
                  <th class="px-2 py-2 text-right font-medium">Klicks</th>
                  <th class="px-2 py-2 text-right font-medium">Klicks Δ 7T</th>
                  <th class="px-2 py-2 text-right font-medium">Impr.</th>
                  <th class="px-2 py-2 text-right font-medium">Impr. Δ 7T</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in details.rows"
                  :key="`${row.query}-${row.pageUrl ?? 'anonymous'}`"
                  class="border-b border-border last:border-0"
                >
                  <td class="min-w-0 px-3 py-2">
                    <div class="truncate text-[13px] font-medium">
                      {{ row.query }}
                    </div>
                    <div
                      v-if="row.pageUrl"
                      class="truncate text-xs text-muted-foreground"
                    >
                      {{ displayUrl(row.pageUrl) }}
                    </div>
                    <div v-else class="text-xs text-muted-foreground">
                      {{
                        row.isAnonymized
                          ? "keine Query von Google"
                          : "alle Seiten"
                      }}
                    </div>
                  </td>
                  <td
                    class="px-2 py-2 text-right font-mono text-[13px] font-semibold"
                  >
                    {{ formatInt(row.clicks) }}
                  </td>
                  <td
                    :class="[
                      'px-2 py-2 text-right font-mono text-[13px] font-semibold',
                      deltaClass(row.clicksDelta7d),
                    ]"
                  >
                    {{ formatSignedNumber(row.clicksDelta7d) }}
                  </td>
                  <td
                    class="px-2 py-2 text-right font-mono text-[13px] font-semibold"
                  >
                    {{ formatInt(row.impressions) }}
                  </td>
                  <td
                    :class="[
                      'px-2 py-2 text-right font-mono text-[13px] font-semibold',
                      deltaClass(row.impressionsDelta7d),
                    ]"
                  >
                    {{ formatSignedNumber(row.impressionsDelta7d) }}
                  </td>
                </tr>
                <tr v-if="details.rows.length === 0">
                  <td
                    colspan="5"
                    class="px-3 py-6 text-center text-sm text-muted-foreground"
                  >
                    Keine Treiber für diesen Tag gefunden.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </div>

    <div class="border-t border-border px-5 py-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="w-full justify-center gap-2"
        @click="emit('annotate', props.date)"
      >
        <Icon name="lucide:bookmark-plus" class="size-4" aria-hidden="true" />
        Als Annotation merken
      </Button>
    </div>
  </aside>
</template>
