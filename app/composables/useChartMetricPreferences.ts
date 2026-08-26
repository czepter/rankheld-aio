import {
  normalizePerformanceChartScale,
  normalizePerformanceMetrics,
  togglePerformanceMetric,
  type PerformanceChartMetric,
  type PerformanceChartScale,
} from "~/utils/project-performance-chart";

type UserPropertyResponse = { key: string; value: unknown };

export type ChartMetricPreferenceKeys = {
  selectedMetrics: string;
  chartScale?: string;
  trendLine?: string;
};

/**
 * Per-dashboard chart preferences (which series are selected, the Tag/Woche/
 * Monat scale, the trend line), stored as user properties so a board opens
 * the way the user left it.
 *
 * Each board passes its own property keys, which is what keeps the four
 * dashboards independent: selecting HTTP-Fehler on OnPage must not change
 * what the Overall board draws.
 *
 * Writes are fire-and-forget against the local ref: the UI must respond to a
 * click immediately, and a failed save is a lost preference, not lost data.
 * The server's normalized answer still wins once it arrives.
 */
export function useChartMetricPreferences(
  keys: ChartMetricPreferenceKeys,
  defaults: {
    metrics: PerformanceChartMetric[];
    scale?: PerformanceChartScale | null;
    trendLine?: boolean;
  },
) {
  const fetchOptions = import.meta.server
    ? { headers: useRequestHeaders(["cookie"]) }
    : undefined;

  const propertyFetch = $fetch as <T>(
    url: string,
    options?: {
      body?: unknown;
      headers?: HeadersInit;
      method?: string;
    },
  ) => Promise<T>;

  const path = (key: string) =>
    `/api/user/properties/${encodeURIComponent(key)}`;

  const load = (key: string) =>
    useAsyncData<UserPropertyResponse>(
      `user-property:${key}`,
      () => propertyFetch<UserPropertyResponse>(path(key), fetchOptions),
      { default: () => ({ key, value: null }) },
    );

  const { data: metricsProperty } = load(keys.selectedMetrics);

  const selectedMetrics = ref<PerformanceChartMetric[]>(
    metricsProperty.value?.value == null
      ? [...defaults.metrics]
      : normalizePerformanceMetrics(metricsProperty.value.value),
  );
  const pending = ref(false);

  watch(metricsProperty, (property) => {
    if (property?.value == null) return;
    selectedMetrics.value = normalizePerformanceMetrics(property.value);
  });

  const persist = async <T>(key: string, value: unknown): Promise<T | null> => {
    try {
      return await propertyFetch<T>(path(key), {
        method: "PUT",
        body: { value },
      });
    } catch (error) {
      console.error(`Failed to save ${key}`, error);
      return null;
    }
  };

  const toggleMetric = async (metric: PerformanceChartMetric | null) => {
    if (metric === null) return;

    const next = togglePerformanceMetric(selectedMetrics.value, metric);
    if (next.join("|") === selectedMetrics.value.join("|")) return;

    selectedMetrics.value = next;
    pending.value = true;

    const response = await persist<UserPropertyResponse>(
      keys.selectedMetrics,
      next,
    );
    if (response) {
      selectedMetrics.value = normalizePerformanceMetrics(response.value);
    }
    pending.value = false;
  };

  const chartScale = ref<PerformanceChartScale | null>(defaults.scale ?? null);
  const trendLine = ref<boolean>(defaults.trendLine ?? false);

  if (keys.chartScale) {
    const { data: scaleProperty } = load(keys.chartScale);
    const read = (value: unknown) =>
      typeof value === "string" ? normalizePerformanceChartScale(value) : null;

    chartScale.value = read(scaleProperty.value?.value) ?? chartScale.value;
    watch(scaleProperty, (property) => {
      chartScale.value = read(property?.value) ?? null;
    });
  }

  if (keys.trendLine) {
    const { data: trendLineProperty } = load(keys.trendLine);

    trendLine.value = trendLineProperty.value?.value === true;
    watch(trendLineProperty, (property) => {
      trendLine.value = property?.value === true;
    });
  }

  const setChartScale = async (scale: PerformanceChartScale) => {
    chartScale.value = scale;
    if (keys.chartScale) await persist(keys.chartScale, scale);
  };

  const setTrendLine = async (enabled: boolean) => {
    trendLine.value = enabled;
    if (keys.trendLine) await persist(keys.trendLine, enabled);
  };

  return {
    selectedMetrics,
    pending,
    toggleMetric,
    chartScale,
    setChartScale,
    trendLine,
    setTrendLine,
  };
}
