<script setup lang="ts">
import type { DateValue } from "@internationalized/date";
import { parseDate } from "@internationalized/date";
import { useElementSize } from "@vueuse/core";
import {
  alignPerformanceTrendToDateRange,
  buildPerformanceAnnotationMarkers,
  buildPerformanceChartBandSegments,
  buildPerformanceChartBars,
  buildPerformanceChartPointCoordinates,
  buildPerformanceChartPoints,
  buildPerformanceChartTrendLine,
  buildPerformanceChartXAxisTicks,
  buildPerformanceChartYAxisRows,
  buildPerformanceChartYAxisTicks,
  DEFAULT_SELECTED_PERFORMANCE_METRICS,
  formatPerformanceChartScaleDateRange,
  formatPerformanceChartTooltipDate,
  formatPerformanceChartTooltipValue,
  getPerformanceTrendMetricValue,
  normalizePerformanceChartScale,
  normalizePerformanceChartAnnotations,
  normalizePerformanceMetrics,
  PERFORMANCE_CHART_SCALE_OPTIONS,
  PERFORMANCE_CHART_METRICS,
  resolvePerformanceAnnotationDate,
  resolvePerformanceAnnotationDateBounds,
  resolvePerformanceChartHoverIndex,
  resolvePerformanceChartPointX,
  resolvePerformanceChartScale,
  resolvePerformanceChartTooltipX,
  resolvePerformanceChartWidth,
  type PerformanceAnnotationMarker,
  type PerformanceChartAnnotation,
  type PerformanceChartMetric,
  type PerformanceChartScale,
  type PerformanceTrendPoint,
} from "~/utils/project-performance-chart";
import { barPath } from "~/utils/rh-chart";
import { seriesInk } from "~/utils/series-ink";

type AnnotationContext = {
  keywords?: readonly string[];
  pages?: readonly string[];
};

type AnnotationDefaultLinks = {
  keywords?: readonly string[];
  pages?: readonly string[];
};

type AnnotationFilter = {
  keyword?: string;
  page?: string;
};

type AnnotationListResponse = {
  annotations: unknown;
  dataStartDate?: unknown;
};

type AnnotationCreateResponse = {
  annotation: unknown;
};

type AnnotationDetailSavePayload = {
  date: string;
  id: string;
  keywords: string[];
  note: string;
  pages: string[];
};

const props = withDefaults(
  defineProps<{
    trend?: readonly PerformanceTrendPoint[];
    dateRange?: { start: string; end: string };
    dateRangeLabel?: string;
    modelValue?: PerformanceChartScale | null;
    showTrendLine?: boolean;
    selectedMetrics?: readonly PerformanceChartMetric[];
    annotationEndpoint?: string;
    annotationFilter?: AnnotationFilter;
    annotationContext?: AnnotationContext;
    annotationDefaultLinks?: AnnotationDefaultLinks;
  }>(),
  {
    trend: () => [],
    dateRangeLabel: "",
    showTrendLine: false,
    selectedMetrics: () => [...DEFAULT_SELECTED_PERFORMANCE_METRICS],
    annotationContext: () => ({ keywords: [], pages: [] }),
    annotationDefaultLinks: () => ({ keywords: [], pages: [] }),
  },
);

const emit = defineEmits<{
  "select-point": [point: PerformanceTrendPoint];
  "update:modelValue": [value: PerformanceChartScale];
  "update:showTrendLine": [value: boolean];
  "annotation-created": [];
}>();

const fallbackClicks = [
  112, 116, 109, 121, 118, 126, 132, 124, 139, 133, 146, 141, 152, 148, 158,
  151, 164, 160, 172, 166, 178, 171, 184, 179, 191, 185, 197, 190, 204, 197,
  211, 204, 218, 209, 224, 216, 231, 222, 238, 229, 244, 236, 251, 242, 258,
  247, 265, 255, 272, 260,
];
const fallbackWidth = 920;
const height = 260;
const padding = 54;
const chartTop = 42;
const chartBottom = height - 30;
const yTickCount: number = 5;
const xAxisLabelY = height - 6;
const xTickCount = 8;
const tooltipWidth = 274;
const tooltipPadding = 16;
const tooltipTop = 14;
const tooltipHeaderY = tooltipTop + 27;
const tooltipRowsTop = tooltipTop + 58;
const tooltipRowHeight = 26;
const tooltipFooterHeight = 44;
const tooltipNoteHeight = 16;
const annotationTooltipWidth = 300;
const annotationTooltipPadding = 16;
const annotationTooltipTop = 18;
const annotationTooltipHeaderHeight = 50;
const annotationTooltipRowHeight = 42;
const chartContainerRef = ref<HTMLElement | null>(null);
const { width: chartContainerWidth } = useElementSize(chartContainerRef);
const chartWidth = computed(() =>
  resolvePerformanceChartWidth(chartContainerWidth.value, fallbackWidth),
);
const hoverIndex = ref<number | null>(null);
const annotations = ref<PerformanceChartAnnotation[]>([]);
const annotationDataStartDate = ref("");
const annotationsPending = ref(false);
const annotationDialogOpen = ref(false);
const annotationDatePickerOpen = ref(false);
const annotationDate = ref("");
const annotationNote = ref("");
const annotationKeywords = ref<string[]>([]);
const annotationPages = ref<string[]>([]);
const annotationKeywordQuery = ref("");
const annotationPageQuery = ref("");
const annotationKeywordComboboxOpen = ref(false);
const annotationPageComboboxOpen = ref(false);
const annotationDetailModalOpen = ref(false);
const selectedAnnotationDetailId = ref<string | null>(null);
const annotationDetailItems = ref<
  Array<{
    date: string;
    id: string;
    keywords: string[];
    note: string;
    pages: string[];
  }>
>([]);
const annotationDetailError = ref("");
const annotationCreateError = ref("");
function resolveSelectedChartScale(
  value: PerformanceChartScale | null | undefined,
) {
  return value
    ? normalizePerformanceChartScale(value)
    : resolvePerformanceChartScale(props.dateRange);
}

const selectedChartScale = ref<PerformanceChartScale>(
  resolveSelectedChartScale(props.modelValue),
);
const trendLineEnabled = ref<boolean>(props.showTrendLine);
const hoveredAnnotationMarkerId = ref<string | null>(null);
const pinnedAnnotationMarkerId = ref<string | null>(null);

const fallbackTrend = computed<PerformanceTrendPoint[]>(() =>
  fallbackClicks.map((clicks, index) => {
    const impressions = Math.round(clicks * 68 + (index % 7) * 120);

    return {
      date: "",
      clicks,
      impressions,
      ctr: impressions > 0 ? clicks / impressions : 0,
      position: 28 - Math.sin(index / 6) * 6 - (index % 5) * 0.6,
    };
  }),
);

const sourceTrend = computed(() =>
  props.trend.length > 0 ? props.trend : fallbackTrend.value,
);

const chartTrend = computed(() =>
  alignPerformanceTrendToDateRange(
    sourceTrend.value,
    props.dateRange,
    selectedChartScale.value,
  ),
);

const activeMetricKeys = computed(() =>
  normalizePerformanceMetrics(props.selectedMetrics),
);

const activeMetricDefinitions = computed(() =>
  PERFORMANCE_CHART_METRICS.filter((metric) =>
    activeMetricKeys.value.includes(metric.key),
  ),
);

const monthFormatter = new Intl.DateTimeFormat("de-DE", { month: "short" });

function monthLabel(value?: string) {
  if (!value) return "";

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime())
    ? ""
    : monthFormatter.format(date).replace(".", "");
}

const axisLabels = computed(() => {
  if (props.trend.length === 0) return ["Mär", "Apr", "Mai"];

  const middleIndex = Math.floor((props.trend.length - 1) / 2);

  return [
    monthLabel(props.trend[0]?.date),
    monthLabel(props.trend[middleIndex]?.date),
    monthLabel(props.trend[props.trend.length - 1]?.date),
  ];
});

const yTickPositions = computed(() =>
  Array.from({ length: yTickCount }, (_, index) => {
    const ratio = yTickCount === 1 ? 0 : index / (yTickCount - 1);
    return chartTop + ratio * (chartBottom - chartTop);
  }),
);

const barWidth = computed(() => {
  const count = chartTrend.value.length;
  const step =
    count > 1
      ? (chartWidth.value - padding * 2) / (count - 1)
      : chartWidth.value;
  return Math.max(2, Math.min(step * 0.6, 16));
});

const series = computed(() =>
  activeMetricDefinitions.value
    .filter((metric) => metric.chartType !== "band")
    .map((metric) => {
      const values = chartTrend.value.map((point) =>
        getPerformanceTrendMetricValue(point, metric.key),
      );
      // Cast to allow optional inverted and domain fields which are defined on
      // specific registry entries but not all (per the as const narrowing).
      const m = metric as typeof metric & {
        inverted?: boolean;
        domain?: { min: number; max: number };
      };
      const inverted = m.inverted === true;
      const fixedDomain = m.domain
        ? { minValue: m.domain.min, maxValue: m.domain.max }
        : {};
      const isBar = metric.chartType === "bar";
      const coordinates = buildPerformanceChartPointCoordinates(values, {
        width: chartWidth.value,
        padding,
        top: chartTop,
        bottom: chartBottom,
        inverted,
        ...fixedDomain,
      });

      return {
        ...metric,
        inverted,
        isBar,
        values,
        coordinates,
        points: isBar
          ? ""
          : buildPerformanceChartPoints(values, {
              width: chartWidth.value,
              padding,
              top: chartTop,
              bottom: chartBottom,
              inverted,
              ...fixedDomain,
            }),
        trendPoints: isBar
          ? ""
          : buildPerformanceChartTrendLine(values, {
              width: chartWidth.value,
              padding,
              top: chartTop,
              bottom: chartBottom,
              inverted,
              ...fixedDomain,
            }),
        bars: isBar
          ? buildPerformanceChartBars(values, {
              width: chartWidth.value,
              padding,
              top: chartTop,
              bottom: chartBottom,
            }).filter(
              (bar): bar is { x: number; y: number; height: number } =>
                bar !== null,
            )
          : [],
        yAxisTicks: buildPerformanceChartYAxisTicks(values, {
          inverted,
          tickCount: yTickCount,
          ...fixedDomain,
        }),
      };
    })
    .filter(
      (metricSeries) =>
        metricSeries.points.length > 0 || metricSeries.bars.length > 0,
    ),
);

const bands = computed(() =>
  activeMetricDefinitions.value
    .filter((metric) => metric.chartType === "band")
    .flatMap((metric) => {
      const [upperKey, lowerKey] = metric.bandKeys;
      const options = {
        width: chartWidth.value,
        padding,
        top: chartTop,
        bottom: chartBottom,
        inverted: metric.inverted === true,
        ...(metric.domain
          ? { minValue: metric.domain.min, maxValue: metric.domain.max }
          : {}),
      };

      // Upper edge of the drawn area is the BEST rank: the axis is inverted,
      // so the smaller number sits higher on screen.
      return buildPerformanceChartBandSegments(
        chartTrend.value.map((point) =>
          getPerformanceTrendMetricValue(point, upperKey),
        ),
        chartTrend.value.map((point) =>
          getPerformanceTrendMetricValue(point, lowerKey),
        ),
        options,
      ).map((points, index) => ({
        key: `${metric.key}-${index}`,
        color: metric.color,
        points,
      }));
    }),
);

const xAxisTicks = computed(() => {
  const dateTicks = buildPerformanceChartXAxisTicks(chartTrend.value, {
    width: chartWidth.value,
    padding,
    maxTicks: xTickCount,
  });

  if (dateTicks.length > 0) return dateTicks;

  return [
    { label: axisLabels.value[0], x: padding },
    { label: axisLabels.value[1], x: chartWidth.value / 2 },
    { label: axisLabels.value[2], x: chartWidth.value - padding },
  ].filter((tick) => tick.label);
});

const primaryYAxisTicks = computed(() =>
  buildPerformanceChartYAxisRows(series.value[0]?.yAxisTicks ?? [], {
    top: chartTop,
    bottom: chartBottom,
    tickPositions: yTickPositions.value,
    inverted: series.value[0]?.inverted,
  }),
);

const secondaryYAxisTicks = computed(() =>
  buildPerformanceChartYAxisRows(series.value[1]?.yAxisTicks ?? [], {
    top: chartTop,
    bottom: chartBottom,
    tickPositions: yTickPositions.value,
    inverted: series.value[1]?.inverted,
  }),
);

const chartTitle = computed(() =>
  activeMetricDefinitions.value.length === 1
    ? activeMetricDefinitions.value[0]!.label
    : "Performance",
);

const primaryAxisLabel = computed(() => series.value[0]?.chartLabel ?? "");
const secondaryAxisLabel = computed(() => series.value[1]?.chartLabel ?? "");

const hasSecondaryAxis = computed(
  () =>
    secondaryAxisLabel.value.length > 0 &&
    secondaryAxisLabel.value !== primaryAxisLabel.value,
);

const hasSeveralSeries = computed(() => series.value.length > 1);
const hasVisibleSeries = computed(
  () => series.value.length > 0 || bands.value.length > 0,
);

const strokeOpacity = computed(() => (hasSeveralSeries.value ? 0.95 : 1));

const axisColor = (index: number) => {
  const color = series.value[index]?.color;
  return color ? seriesInk(color) : "currentColor";
};

const axisStyle = (index: number) => ({ fill: axisColor(index) });

const lineStyle = (color: string) => ({
  filter: `drop-shadow(0 0 3px ${color}44)`,
});

const xTickAnchor = (x: number) => {
  if (x <= padding + 1) return "start";
  if (x >= chartWidth.value - padding - 1) return "end";
  return "middle";
};

const activeHoverIndex = computed(() => {
  if (hoverIndex.value === null || chartTrend.value.length === 0) return null;

  return Math.max(0, Math.min(chartTrend.value.length - 1, hoverIndex.value));
});

const hoverX = computed(() =>
  activeHoverIndex.value === null
    ? null
    : resolvePerformanceChartPointX(activeHoverIndex.value, {
        count: chartTrend.value.length,
        width: chartWidth.value,
        padding,
      }),
);

const hoverRows = computed(() => {
  const index = activeHoverIndex.value;
  if (index === null) return [];

  return series.value.map((metricSeries) => ({
    key: metricSeries.key,
    label: metricSeries.label,
    color: metricSeries.color,
    value: formatPerformanceChartTooltipValue(
      metricSeries.values[index] ?? null,
      metricSeries.key,
    ),
    coordinate: metricSeries.coordinates[index] ?? null,
  }));
});

const hoverPoint = computed(() =>
  activeHoverIndex.value === null
    ? null
    : chartTrend.value[activeHoverIndex.value],
);

// SERP measurement diagnostics: how deep the day was measured and how many
// keywords are incomplete. Only SERP points carry these fields.
const hoverNotes = computed(() => {
  const point = hoverPoint.value;
  if (!point) return [];
  const notes: string[] = [];
  if (typeof point.serpMeasuredDepth === "number") {
    notes.push(`Gemessen bis Position ${point.serpMeasuredDepth}`);
  }
  if (
    typeof point.serpIncompleteKeywords === "number" &&
    point.serpIncompleteKeywords > 0 &&
    typeof point.serpUnitCount === "number"
  ) {
    notes.push(
      `${point.serpIncompleteKeywords} von ${point.serpUnitCount} Keywords unvollständig`,
    );
  }
  return notes;
});

const tooltipX = computed(() =>
  hoverX.value === null
    ? tooltipPadding
    : resolvePerformanceChartTooltipX({
        anchorX: hoverX.value,
        chartWidth: chartWidth.value,
        tooltipWidth,
        padding: tooltipPadding,
        offset: 12,
      }),
);

const tooltipHeight = computed(
  () =>
    tooltipRowsTop -
    tooltipTop +
    hoverRows.value.length * tooltipRowHeight +
    hoverNotes.value.length * tooltipNoteHeight +
    tooltipFooterHeight,
);

const savedAnnotationMarkers = computed(() =>
  buildPerformanceAnnotationMarkers({
    annotations: annotations.value,
    trend: chartTrend.value,
    scale: selectedChartScale.value,
    width: chartWidth.value,
    padding,
  }),
);

const activeAnnotationMarker = computed(() => {
  const markerId =
    pinnedAnnotationMarkerId.value ?? hoveredAnnotationMarkerId.value;
  if (!markerId) return null;

  return (
    savedAnnotationMarkers.value.find((marker) => marker.id === markerId) ??
    null
  );
});

const annotationTooltipHeight = computed(() =>
  activeAnnotationMarker.value
    ? annotationTooltipHeaderHeight +
      activeAnnotationMarker.value.annotations.length *
        annotationTooltipRowHeight +
      annotationTooltipPadding
    : 0,
);

const annotationTooltipX = computed(() =>
  activeAnnotationMarker.value === null
    ? annotationTooltipPadding
    : resolvePerformanceChartTooltipX({
        anchorX: activeAnnotationMarker.value.x,
        chartWidth: chartWidth.value,
        tooltipWidth: annotationTooltipWidth,
        padding: annotationTooltipPadding,
        offset: 12,
      }),
);

function formatChartScaleDateRange(value: string) {
  return formatPerformanceChartScaleDateRange(
    value,
    selectedChartScale.value,
    props.dateRange,
  );
}

function showAnnotationMarker(marker: PerformanceAnnotationMarker) {
  hoveredAnnotationMarkerId.value = marker.id;
}

function hideAnnotationMarker(marker: PerformanceAnnotationMarker) {
  if (hoveredAnnotationMarkerId.value === marker.id) {
    hoveredAnnotationMarkerId.value = null;
  }
}

function openAnnotationMarkerModal(marker: PerformanceAnnotationMarker) {
  pinnedAnnotationMarkerId.value = marker.id;
  hoveredAnnotationMarkerId.value = marker.id;
  annotationDetailItems.value = marker.annotations.map((annotation) => ({
    id: annotation.id,
    date: annotation.sourceDate,
    note: annotation.note,
    keywords: [...annotation.keywords],
    pages: [...annotation.pages],
  }));
  selectedAnnotationDetailId.value = marker.annotations[0]?.id ?? null;
  annotationDetailError.value = "";
  annotationDetailModalOpen.value = true;
}

function handleAnnotationMarkerKeydown(
  event: KeyboardEvent,
  marker: PerformanceAnnotationMarker,
) {
  if (event.key !== "Enter" && event.key !== " ") return;

  event.preventDefault();
  openAnnotationMarkerModal(marker);
}

const annotationDateBounds = computed(() =>
  resolvePerformanceAnnotationDateBounds({
    dateRange: props.dateRange,
    trend: sourceTrend.value,
  }),
);
const annotationDateMin = computed(
  () => annotationDataStartDate.value || annotationDateBounds.value.min,
);
const annotationDateMax = computed(() => annotationDateBounds.value.max);

function dateValueFromIso(value: string) {
  try {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseDate(value) : undefined;
  } catch {
    return undefined;
  }
}

const annotationCalendarValue = computed<DateValue | undefined>({
  get: () => dateValueFromIso(annotationDate.value),
  set: (value) => {
    if (value) {
      annotationDate.value = value.toString();
    }
    annotationDatePickerOpen.value = false;
  },
});

const annotationDateMinValue = computed(() =>
  dateValueFromIso(annotationDateMin.value),
);
const annotationDateMaxValue = computed(() =>
  dateValueFromIso(annotationDateMax.value),
);

function linkDraft(value: readonly string[] | undefined) {
  return Array.from(new Set(value ?? []))
    .filter((item) => item.trim().length > 0)
    .map((item) => item.trim());
}

function normalizeLinkList(value: readonly string[]) {
  return value
    .flatMap((item) => item.split(/[\n,]+/))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function uniqueLinks(value: readonly string[]) {
  return Array.from(new Set(normalizeLinkList(value)));
}

const keywordOptions = computed(() =>
  uniqueLinks([
    ...(props.annotationContext.keywords ?? []),
    ...annotations.value.flatMap((annotation) => annotation.keywords),
    ...annotationKeywords.value,
  ]),
);

const pageOptions = computed(() =>
  uniqueLinks([
    ...(props.annotationContext.pages ?? []),
    ...annotations.value.flatMap((annotation) => annotation.pages),
    ...annotationPages.value,
  ]),
);

function filteredLinkOptions(
  options: readonly string[],
  selected: readonly string[],
  query: string,
) {
  const normalizedQuery = query.trim().toLocaleLowerCase("de-DE");
  const selectedSet = new Set(selected);

  return options
    .filter((option) => !selectedSet.has(option))
    .filter(
      (option) =>
        normalizedQuery.length === 0 ||
        option.toLocaleLowerCase("de-DE").includes(normalizedQuery),
    )
    .slice(0, 8);
}

const filteredKeywordOptions = computed(() =>
  filteredLinkOptions(
    keywordOptions.value,
    annotationKeywords.value,
    annotationKeywordQuery.value,
  ),
);

const filteredPageOptions = computed(() =>
  filteredLinkOptions(
    pageOptions.value,
    annotationPages.value,
    annotationPageQuery.value,
  ),
);

function addAnnotationKeyword(value: string) {
  const links = uniqueLinks([...annotationKeywords.value, value]);
  annotationKeywords.value = links;
  annotationKeywordQuery.value = "";
  annotationKeywordComboboxOpen.value = false;
}

function addAnnotationPage(value: string) {
  const links = uniqueLinks([...annotationPages.value, value]);
  annotationPages.value = links;
  annotationPageQuery.value = "";
  annotationPageComboboxOpen.value = false;
}

function removeAnnotationKeyword(value: string) {
  annotationKeywords.value = annotationKeywords.value.filter(
    (keyword) => keyword !== value,
  );
}

function removeAnnotationPage(value: string) {
  annotationPages.value = annotationPages.value.filter(
    (page) => page !== value,
  );
}

function addKeywordQuery() {
  if (annotationKeywordQuery.value.trim()) {
    addAnnotationKeyword(annotationKeywordQuery.value);
  }
}

function addPageQuery() {
  if (annotationPageQuery.value.trim()) {
    addAnnotationPage(annotationPageQuery.value);
  }
}

function handleAnnotationKeywordKeydown(event: KeyboardEvent) {
  if (event.key !== ",") return;

  event.preventDefault();
  addKeywordQuery();
}

function handleAnnotationPageKeydown(event: KeyboardEvent) {
  if (event.key !== ",") return;

  event.preventDefault();
  addPageQuery();
}

function createAnnotationId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `annotation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function annotationListPath() {
  if (!props.annotationEndpoint) return null;

  const params = new URLSearchParams();
  const range = props.dateRange;

  if (range?.start) params.set("startDate", range.start);
  if (range?.end) params.set("endDate", range.end);
  if (props.annotationFilter?.keyword) {
    params.set("keyword", props.annotationFilter.keyword);
  }
  if (props.annotationFilter?.page) {
    params.set("page", props.annotationFilter.page);
  }

  const query = params.toString();
  return query
    ? `${props.annotationEndpoint}?${query}`
    : props.annotationEndpoint;
}

async function loadAnnotations() {
  const path = annotationListPath();

  if (!import.meta.client || !path) {
    annotations.value = [];
    annotationDataStartDate.value = "";
    return;
  }

  annotationsPending.value = true;
  try {
    const response = await $fetch<AnnotationListResponse>(path);
    annotations.value = normalizePerformanceChartAnnotations(
      response.annotations,
    );
    annotationDataStartDate.value =
      typeof response.dataStartDate === "string"
        ? response.dataStartDate.trim()
        : "";
  } catch (error) {
    console.error("Failed to load chart annotations", error);
    annotations.value = [];
    annotationDataStartDate.value = "";
  } finally {
    annotationsPending.value = false;
  }
}

function openAnnotationDialog(targetPoint?: PerformanceTrendPoint | null) {
  const targetDate = targetPoint
    ? resolvePerformanceAnnotationDate(targetPoint, chartTrend.value)
    : annotationDateMax.value;
  if (!targetDate) return;

  annotationDate.value = targetDate;
  annotationNote.value = "";
  annotationKeywords.value = linkDraft(props.annotationDefaultLinks.keywords);
  annotationPages.value = linkDraft(props.annotationDefaultLinks.pages);
  annotationKeywordQuery.value = "";
  annotationPageQuery.value = "";
  annotationCreateError.value = "";
  annotationDatePickerOpen.value = false;
  annotationDialogOpen.value = true;
}

function handleContextMenu(event: MouseEvent) {
  if (!hoverPoint.value) return;

  event.preventDefault();
  openAnnotationDialog(hoverPoint.value);
}

function handleChartKeydown(event: KeyboardEvent) {
  if (event.key !== "Enter" || (!event.metaKey && !event.ctrlKey)) return;

  event.preventDefault();
  openAnnotationDialog(hoverPoint.value);
}

function handleChartScaleUpdate(value: unknown) {
  const nextScale = normalizePerformanceChartScale(value);

  selectedChartScale.value = nextScale;
  emit("update:modelValue", nextScale);
}

function toggleTrendLine() {
  const nextValue = !trendLineEnabled.value;

  trendLineEnabled.value = nextValue;
  emit("update:showTrendLine", nextValue);
}

async function saveAnnotation() {
  const note = annotationNote.value.trim();
  if (!annotationDate.value || !note) return;

  const previousAnnotations = annotations.value;
  const nextAnnotation: PerformanceChartAnnotation = {
    id: createAnnotationId(),
    date: annotationDate.value,
    note,
    keywords: uniqueLinks(annotationKeywords.value),
    pages: uniqueLinks(annotationPages.value),
    createdAt: new Date().toISOString(),
  };
  annotations.value = [...annotations.value, nextAnnotation].sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  if (!import.meta.client || !props.annotationEndpoint) {
    annotationDialogOpen.value = false;
    return;
  }

  annotationsPending.value = true;
  annotationCreateError.value = "";
  try {
    const response = await $fetch<AnnotationCreateResponse>(
      props.annotationEndpoint,
      {
        method: "POST",
        body: {
          date: nextAnnotation.date,
          note: nextAnnotation.note,
          keywords: nextAnnotation.keywords,
          pages: nextAnnotation.pages,
        },
      },
    );
    const saved = normalizePerformanceChartAnnotations([response.annotation]);
    if (saved[0]) {
      annotations.value = [
        ...annotations.value.filter(
          (annotation) => annotation.id !== nextAnnotation.id,
        ),
        saved[0],
      ].sort((a, b) => a.date.localeCompare(b.date));
    }
    annotationDialogOpen.value = false;
    emit("annotation-created");
  } catch (error) {
    console.error("Failed to save chart annotation", error);
    annotations.value = previousAnnotations;
    annotationCreateError.value = "Notiz konnte nicht gespeichert werden.";
  } finally {
    annotationsPending.value = false;
  }
}

async function saveAnnotationDetail(payload: AnnotationDetailSavePayload) {
  if (!import.meta.client || !props.annotationEndpoint) return;

  annotationsPending.value = true;
  annotationDetailError.value = "";
  try {
    const response = await $fetch<AnnotationCreateResponse>(
      `${props.annotationEndpoint}/${encodeURIComponent(payload.id)}`,
      {
        method: "PUT",
        body: {
          date: payload.date,
          note: payload.note,
          keywords: payload.keywords,
          pages: payload.pages,
        },
      },
    );
    const saved = normalizePerformanceChartAnnotations([response.annotation]);
    if (saved[0]) {
      annotations.value = [
        ...annotations.value.filter(
          (annotation) => annotation.id !== payload.id,
        ),
        saved[0],
      ].sort((a, b) => a.date.localeCompare(b.date));
    }
    annotationDetailModalOpen.value = false;
  } catch (error) {
    console.error("Failed to update chart annotation", error);
    annotationDetailError.value = "Notiz konnte nicht gespeichert werden.";
  } finally {
    annotationsPending.value = false;
  }
}

function handlePointerMove(event: PointerEvent) {
  const svg = event.currentTarget as SVGSVGElement;
  const rect = svg.getBoundingClientRect();

  if (rect.width <= 0) return;

  const pointerX =
    (event.clientX - rect.left) * (chartWidth.value / rect.width);
  hoverIndex.value = resolvePerformanceChartHoverIndex(pointerX, {
    count: chartTrend.value.length,
    width: chartWidth.value,
    padding,
  });
}

function selectChartPoint(event: MouseEvent) {
  const svg = event.currentTarget as SVGSVGElement;
  const rect = svg.getBoundingClientRect();

  if (rect.width <= 0 || chartTrend.value.length === 0) return;

  const pointerX =
    (event.clientX - rect.left) * (chartWidth.value / rect.width);
  const index = resolvePerformanceChartHoverIndex(pointerX, {
    count: chartTrend.value.length,
    width: chartWidth.value,
    padding,
  });
  if (index === null) return;

  const point = chartTrend.value[index];

  if (!point?.date) return;

  hoverIndex.value = index;
  emit("select-point", point);
}

function clearHover() {
  hoverIndex.value = null;
}

watch(
  () => [
    props.annotationEndpoint,
    props.dateRange?.start,
    props.dateRange?.end,
    props.annotationFilter?.keyword,
    props.annotationFilter?.page,
  ],
  () => {
    void loadAnnotations();
  },
  { immediate: true },
);

watch(
  () => [props.dateRange?.start, props.dateRange?.end],
  () => {
    if (!props.modelValue) {
      selectedChartScale.value = resolvePerformanceChartScale(props.dateRange);
    }
  },
);

watch(
  () => props.modelValue,
  (value) => {
    if (value) {
      selectedChartScale.value = normalizePerformanceChartScale(value);
    }
  },
);

watch(
  () => props.showTrendLine,
  (value) => {
    trendLineEnabled.value = value;
  },
);

defineExpose({
  openAnnotationDialog,
});
</script>

<template>
  <div class="prototype-card overflow-hidden">
    <div
      class="flex items-center justify-between border-b border-border px-4 py-3"
    >
      <h2 class="text-sm font-semibold">{{ chartTitle }}</h2>
      <div class="flex items-center gap-3 text-xs text-muted-foreground">
        <span>{{ props.dateRangeLabel }}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="h-8 gap-1.5 px-2.5 text-xs"
          aria-label="Notiz hinzufügen"
          @click="openAnnotationDialog(hoverPoint)"
        >
          <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
          <span class="hidden sm:inline">Notiz</span>
        </Button>
        <Button
          type="button"
          :variant="trendLineEnabled ? 'secondary' : 'outline'"
          size="sm"
          class="h-8 gap-1.5 px-2.5 text-xs"
          :aria-pressed="trendLineEnabled"
          aria-label="Trend-Linie anzeigen"
          @click="toggleTrendLine"
        >
          <Icon name="lucide:trending-up" class="size-3.5" aria-hidden="true" />
          <span class="hidden sm:inline">Trend</span>
        </Button>
        <Select
          :model-value="selectedChartScale"
          @update:model-value="handleChartScaleUpdate"
        >
          <SelectTrigger
            class="h-8 w-32 bg-transparent text-xs text-foreground shadow-none"
            aria-label="Chart-Skalierung"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem
              v-for="option in PERFORMANCE_CHART_SCALE_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </SelectItem>
          </SelectContent>
        </Select>
        <span v-if="annotationsPending" class="sr-only" aria-live="polite">
          Notizen werden geladen
        </span>
      </div>
    </div>
    <div ref="chartContainerRef" class="px-5 pb-2 pt-5">
      <svg
        class="h-[260px] w-full"
        :viewBox="`0 0 ${chartWidth} ${height}`"
        role="img"
        aria-label="Trend chart"
        tabindex="0"
        @pointermove="handlePointerMove"
        @pointerleave="clearHover"
        @pointercancel="clearHover"
        @click="selectChartPoint"
        @contextmenu="handleContextMenu"
        @keydown="handleChartKeydown"
      >
        <text
          :x="padding"
          y="20"
          class="text-[11px] font-medium"
          :style="axisStyle(0)"
        >
          {{ primaryAxisLabel }}
        </text>
        <text
          v-if="hasSecondaryAxis"
          :x="chartWidth - padding"
          y="20"
          text-anchor="end"
          class="text-[11px] font-medium"
          :style="axisStyle(1)"
        >
          {{ secondaryAxisLabel }}
        </text>
        <g v-for="(y, index) in yTickPositions" :key="y">
          <line
            :x1="padding"
            :x2="chartWidth - padding"
            :y1="y"
            :y2="y"
            stroke="currentColor"
            class="text-border"
            stroke-width="1"
          />
          <text
            v-if="primaryYAxisTicks[index]"
            :x="padding - 8"
            :y="primaryYAxisTicks[index]!.y + 4"
            text-anchor="end"
            class="tabular-nums text-[10px] text-muted-foreground"
            fill="currentColor"
          >
            {{ primaryYAxisTicks[index]!.label }}
          </text>
          <text
            v-if="hasSecondaryAxis && secondaryYAxisTicks[index]"
            :x="chartWidth - padding + 8"
            :y="secondaryYAxisTicks[index]!.y + 4"
            text-anchor="start"
            class="tabular-nums text-[10px] text-muted-foreground"
            fill="currentColor"
          >
            {{ secondaryYAxisTicks[index]!.label }}
          </text>
        </g>
        <polygon
          v-for="band in bands"
          :key="band.key"
          :points="band.points"
          :fill="band.color"
          fill-opacity="0.12"
          stroke="none"
        />
        <template
          v-for="metricSeries in series"
          :key="`bars-${metricSeries.key}`"
        >
          <path
            v-for="(bar, barIndex) in metricSeries.bars"
            :key="`${metricSeries.key}-${barIndex}`"
            :d="
              barPath(
                {
                  x: bar.x - barWidth / 2,
                  width: barWidth,
                  base: bar.y + bar.height,
                  tip: bar.y,
                },
                1.5,
              )
            "
            :fill="metricSeries.color"
            fill-opacity="0.75"
          />
        </template>
        <polyline
          v-for="metricSeries in series"
          v-show="metricSeries.points.length > 0"
          :key="metricSeries.key"
          :points="metricSeries.points"
          fill="none"
          :stroke="metricSeries.color"
          :stroke-opacity="strokeOpacity"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2.4"
          :style="lineStyle(metricSeries.color)"
        />
        <polyline
          v-for="metricSeries in series"
          v-show="trendLineEnabled && metricSeries.trendPoints.length > 0"
          :key="`trend-${metricSeries.key}`"
          :points="metricSeries.trendPoints"
          fill="none"
          :stroke="metricSeries.color"
          stroke-opacity="0.55"
          stroke-linecap="round"
          stroke-dasharray="6 5"
          stroke-width="1.6"
        />
        <text
          v-if="!hasVisibleSeries"
          :x="chartWidth / 2"
          :y="chartTop + (chartBottom - chartTop) / 2"
          text-anchor="middle"
          class="text-[12px] text-muted-foreground"
          fill="currentColor"
        >
          Keine Verlaufsdaten für diese Metrik
        </text>
        <g
          v-for="annotation in savedAnnotationMarkers"
          :key="annotation.id"
          class="cursor-pointer outline-none"
          role="button"
          tabindex="0"
          :aria-label="`Notiz ${annotation.number}: ${annotation.label}`"
          @pointerenter="showAnnotationMarker(annotation)"
          @pointerleave="hideAnnotationMarker(annotation)"
          @focus="showAnnotationMarker(annotation)"
          @blur="hideAnnotationMarker(annotation)"
          @click.stop="openAnnotationMarkerModal(annotation)"
          @keydown="handleAnnotationMarkerKeydown($event, annotation)"
        >
          <title>{{ annotation.label }}</title>
          <circle
            :cx="annotation.x"
            :cy="chartBottom + 14"
            r="16"
            fill="transparent"
          />
          <circle
            :cx="annotation.x"
            :cy="chartBottom + 14"
            r="8"
            :fill="
              activeAnnotationMarker?.id === annotation.id
                ? 'var(--primary)'
                : 'var(--muted-foreground)'
            "
            :fill-opacity="
              activeAnnotationMarker?.id === annotation.id ? 1 : 0.72
            "
            stroke="var(--card)"
            stroke-width="2"
          />
          <text
            :x="annotation.x"
            :y="chartBottom + 18"
            text-anchor="middle"
            class="text-[10px] font-semibold"
            fill="var(--card)"
          >
            {{ annotation.number }}
          </text>
        </g>
        <g
          v-if="activeAnnotationMarker"
          :transform="`translate(${annotationTooltipX}, ${annotationTooltipTop})`"
          pointer-events="none"
          style="filter: drop-shadow(0 8px 18px rgb(0 0 0 / 0.28))"
        >
          <rect
            :width="annotationTooltipWidth"
            :height="annotationTooltipHeight"
            rx="4"
            fill="var(--popover)"
            stroke="var(--border)"
          />
          <text
            x="16"
            y="28"
            class="text-[12px] font-semibold"
            fill="var(--popover-foreground)"
          >
            Notiz {{ activeAnnotationMarker.number }}
          </text>
          <text
            x="16"
            y="46"
            class="text-[11px]"
            fill="var(--muted-foreground)"
          >
            {{ formatChartScaleDateRange(activeAnnotationMarker.date) }}
          </text>
          <g
            v-for="(item, itemIndex) in activeAnnotationMarker.annotations"
            :key="item.id"
            :transform="`translate(0, ${annotationTooltipHeaderHeight + itemIndex * annotationTooltipRowHeight})`"
          >
            <text
              x="16"
              y="12"
              class="text-[12px] font-medium"
              fill="var(--popover-foreground)"
            >
              {{ item.note }}
            </text>
            <text
              x="16"
              y="30"
              class="text-[11px]"
              fill="var(--muted-foreground)"
            >
              {{ formatPerformanceChartTooltipDate(item.sourceDate) }}
            </text>
          </g>
        </g>
        <text
          v-for="tick in xAxisTicks"
          :key="`${tick.label}-${tick.x}`"
          :x="tick.x"
          :y="xAxisLabelY"
          :text-anchor="xTickAnchor(tick.x)"
          class="tabular-nums text-[10px] text-muted-foreground"
          fill="currentColor"
        >
          {{ tick.label }}
        </text>
        <g
          v-if="hoverPoint && hoverX !== null && !activeAnnotationMarker"
          pointer-events="none"
        >
          <line
            :x1="hoverX"
            :x2="hoverX"
            :y1="chartTop"
            :y2="chartBottom"
            stroke="currentColor"
            stroke-dasharray="1 2"
            stroke-width="1"
            class="text-border"
          />
          <template v-for="row in hoverRows" :key="`dot-${row.key}`">
            <circle
              v-if="row.coordinate"
              :cx="row.coordinate.x"
              :cy="row.coordinate.y"
              r="4"
              fill="var(--card)"
              :stroke="row.color"
              stroke-width="2.5"
            />
          </template>
          <g
            :transform="`translate(${tooltipX}, ${tooltipTop})`"
            style="filter: drop-shadow(0 8px 18px rgb(0 0 0 / 0.28))"
          >
            <rect
              :width="tooltipWidth"
              :height="tooltipHeight"
              rx="4"
              fill="var(--popover)"
              stroke="var(--border)"
            />
            <text
              x="16"
              :y="tooltipHeaderY - tooltipTop"
              class="text-[12px] font-semibold"
              fill="var(--popover-foreground)"
            >
              {{ formatChartScaleDateRange(hoverPoint.date) }}
            </text>
            <g
              v-for="(row, rowIndex) in hoverRows"
              :key="`tooltip-${row.key}`"
              :transform="`translate(0, ${tooltipRowsTop - tooltipTop + rowIndex * tooltipRowHeight})`"
            >
              <line
                x1="16"
                x2="25"
                y1="0"
                y2="0"
                :stroke="row.color"
                stroke-linecap="round"
                stroke-width="4"
              />
              <text
                x="39"
                y="4"
                class="text-[12px]"
                fill="var(--muted-foreground)"
              >
                {{ row.label }}
              </text>
              <text
                x="240"
                y="4"
                text-anchor="end"
                class="text-[12px] font-semibold"
                fill="var(--popover-foreground)"
              >
                {{ row.value }}
              </text>
            </g>
            <text
              v-for="(note, noteIndex) in hoverNotes"
              :key="`tooltip-note-${noteIndex}`"
              x="16"
              :y="
                tooltipHeight -
                tooltipFooterHeight -
                (hoverNotes.length - 1 - noteIndex) * tooltipNoteHeight +
                4
              "
              class="text-[11px]"
              fill="var(--muted-foreground)"
            >
              {{ note }}
            </text>
            <text
              x="16"
              :y="tooltipHeight - 26"
              class="text-[11px]"
              fill="var(--muted-foreground)"
            >
              Rechtsklicken oder ⌘ + Enter verwenden, um
            </text>
            <text
              x="16"
              :y="tooltipHeight - 8"
              class="text-[11px]"
              fill="var(--muted-foreground)"
            >
              eine Notiz hinzuzufügen
            </text>
          </g>
        </g>
      </svg>
    </div>
  </div>
  <div
    v-if="annotationDialogOpen"
    class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 px-4"
  >
    <form
      class="w-full max-w-lg rounded-md border border-border bg-card p-5 shadow-xl"
      @submit.prevent="saveAnnotation"
    >
      <div class="mb-4 flex items-start justify-between gap-4">
        <div>
          <h3 class="text-sm font-semibold">Notiz erstellen</h3>
          <p class="mt-1 text-xs text-muted-foreground">
            {{ formatPerformanceChartTooltipDate(annotationDate) }}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="size-8"
          aria-label="Schließen"
          @click="annotationDialogOpen = false"
        >
          <Icon name="lucide:x" class="size-4" aria-hidden="true" />
        </Button>
      </div>

      <label class="mb-4 block">
        <span class="mb-1.5 block text-xs font-medium text-muted-foreground">
          Datum
        </span>
        <Popover v-model:open="annotationDatePickerOpen">
          <PopoverTrigger as-child>
            <Button
              type="button"
              variant="outline"
              class="h-10 w-full justify-between rounded-md border-input bg-transparent px-3 text-left font-normal"
            >
              <span>{{
                formatPerformanceChartTooltipDate(annotationDate)
              }}</span>
              <Icon
                name="lucide:calendar"
                class="size-4 text-muted-foreground"
                aria-hidden="true"
              />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" class="w-auto p-0">
            <Calendar
              v-model="annotationCalendarValue"
              locale="de-DE"
              :min-value="annotationDateMinValue"
              :max-value="annotationDateMaxValue"
              :default-placeholder="
                annotationCalendarValue ??
                annotationDateMaxValue ??
                annotationDateMinValue
              "
              initial-focus
            />
          </PopoverContent>
        </Popover>
      </label>

      <label class="mb-4 block">
        <span class="mb-1.5 block text-xs font-medium text-muted-foreground">
          Notiz
        </span>
        <textarea
          v-model="annotationNote"
          class="min-h-24 w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          placeholder="Was ist an diesem Datum passiert?"
          required
        />
      </label>

      <div class="grid gap-4">
        <div class="block">
          <span class="mb-1.5 block text-xs font-medium text-muted-foreground">
            Keywords
          </span>
          <div class="relative">
            <div
              class="min-h-24 rounded-md border border-input bg-transparent px-2 py-2 transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
            >
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="keyword in annotationKeywords"
                  :key="keyword"
                  class="inline-flex max-w-full items-center gap-1 rounded-sm border border-border bg-secondary px-2 py-1 text-xs"
                >
                  <span class="truncate">{{ keyword }}</span>
                  <button
                    type="button"
                    class="text-muted-foreground hover:text-foreground"
                    :aria-label="`${keyword} entfernen`"
                    @click="removeAnnotationKeyword(keyword)"
                  >
                    <Icon name="lucide:x" class="size-3" aria-hidden="true" />
                  </button>
                </span>
                <input
                  v-model="annotationKeywordQuery"
                  class="min-w-28 flex-1 bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
                  placeholder="Keyword suchen"
                  autocomplete="off"
                  @focus="annotationKeywordComboboxOpen = true"
                  @input="annotationKeywordComboboxOpen = true"
                  @keydown.enter.prevent="addKeywordQuery"
                  @keydown="handleAnnotationKeywordKeydown"
                />
              </div>
            </div>
            <div
              v-if="
                annotationKeywordComboboxOpen &&
                (filteredKeywordOptions.length > 0 ||
                  annotationKeywordQuery.trim())
              "
              class="absolute z-10 mt-1 max-h-44 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-lg"
            >
              <button
                v-for="option in filteredKeywordOptions"
                :key="option"
                type="button"
                class="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-secondary"
                @mousedown.prevent="addAnnotationKeyword(option)"
              >
                <span class="truncate">{{ option }}</span>
                <Icon
                  name="lucide:plus"
                  class="size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </button>
              <button
                v-if="
                  annotationKeywordQuery.trim() &&
                  !annotationKeywords.includes(annotationKeywordQuery.trim())
                "
                type="button"
                class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
                @mousedown.prevent="addKeywordQuery"
              >
                <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
                <span class="truncate">{{
                  annotationKeywordQuery.trim()
                }}</span>
              </button>
            </div>
          </div>
        </div>
        <div class="block">
          <span class="mb-1.5 block text-xs font-medium text-muted-foreground">
            Seiten
          </span>
          <div class="relative">
            <div
              class="min-h-24 rounded-md border border-input bg-transparent px-2 py-2 transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
            >
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="page in annotationPages"
                  :key="page"
                  class="inline-flex max-w-full items-center gap-1 rounded-sm border border-border bg-secondary px-2 py-1 text-xs"
                >
                  <span class="truncate">{{ page }}</span>
                  <button
                    type="button"
                    class="text-muted-foreground hover:text-foreground"
                    :aria-label="`${page} entfernen`"
                    @click="removeAnnotationPage(page)"
                  >
                    <Icon name="lucide:x" class="size-3" aria-hidden="true" />
                  </button>
                </span>
                <input
                  v-model="annotationPageQuery"
                  class="min-w-28 flex-1 bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
                  placeholder="Seite suchen"
                  autocomplete="off"
                  @focus="annotationPageComboboxOpen = true"
                  @input="annotationPageComboboxOpen = true"
                  @keydown.enter.prevent="addPageQuery"
                  @keydown="handleAnnotationPageKeydown"
                />
              </div>
            </div>
            <div
              v-if="
                annotationPageComboboxOpen &&
                (filteredPageOptions.length > 0 || annotationPageQuery.trim())
              "
              class="absolute z-10 mt-1 max-h-44 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-lg"
            >
              <button
                v-for="option in filteredPageOptions"
                :key="option"
                type="button"
                class="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-secondary"
                @mousedown.prevent="addAnnotationPage(option)"
              >
                <span class="truncate">{{ option }}</span>
                <Icon
                  name="lucide:plus"
                  class="size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </button>
              <button
                v-if="
                  annotationPageQuery.trim() &&
                  !annotationPages.includes(annotationPageQuery.trim())
                "
                type="button"
                class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
                @mousedown.prevent="addPageQuery"
              >
                <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
                <span class="truncate">{{ annotationPageQuery.trim() }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <p v-if="annotationCreateError" class="mt-4 text-sm text-destructive">
        {{ annotationCreateError }}
      </p>

      <div class="mt-5 flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          @click="annotationDialogOpen = false"
        >
          Abbrechen
        </Button>
        <Button type="submit" :disabled="annotationsPending">
          Speichern
        </Button>
      </div>
    </form>
  </div>
  <AppAnnotationDetailModal
    v-model:open="annotationDetailModalOpen"
    v-model:selected-annotation-id="selectedAnnotationDetailId"
    :annotations="annotationDetailItems"
    :pending="annotationsPending"
    :error-text="annotationDetailError"
    @save="saveAnnotationDetail"
  />
</template>
