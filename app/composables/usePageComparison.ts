/*
 * The data of the page comparison page: the analyses of one tracked keyword,
 * the one that is shown, its weekly positions, and polling while it runs.
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";

import {
  QUEUE_WAIT_MS,
  RUN_DEADLINE_MS,
  RUN_GRACE_MS,
} from "~~/shared/utils/page-comparison-columns";
import type {
  ComparisonPositionHistoryDto,
  PageComparisonDto,
  PageComparisonListItemDto,
} from "~~/shared/types/page-comparison";

/** First wait between two asks, the longest wait, and the factor between. */
export const POLL_START_MS = 2500;
export const POLL_MAX_MS = 10_000;
export const POLL_BACKOFF = 1.5;
/** So many failed asks in a row end the polling. */
export const POLL_FAILURES = 5;

export type ComparisonViewState =
  "loading" | "empty" | "running" | "ready" | "failed" | "error";

/** What changes while a run goes on: if none of it did, ask less often. */
const progressSignature = (cmp: PageComparisonDto) =>
  `${cmp.progress.finished}|${cmp.pages
    .map((page) => `${page.status}:${page.lighthouseRunsDone}`)
    .join(",")}`;

export function usePageComparison(projectId: string, trackedId: string) {
  const route = useRoute();
  const headers = import.meta.server
    ? useRequestHeaders(["cookie"])
    : undefined;
  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const listUrl = `${base}/tracked-keywords/${encodeURIComponent(trackedId)}/page-comparisons`;
  const itemUrl = (id: string) =>
    `${base}/page-comparisons/${encodeURIComponent(id)}`;

  const list = ref<PageComparisonListItemDto[]>([]);
  const listState = ref<"loading" | "ready" | "failed">("loading");
  const comparison = ref<PageComparisonDto | null>(null);
  const comparisonFailed = ref(false);
  const comparisonLoading = ref(false);
  const polling = ref(false);
  const pollFailed = ref(false);
  const positions = ref<ComparisonPositionHistoryDto | null>(null);
  const positionsState = ref<"loading" | "ready" | "failed">("loading");

  const analysisParam = computed(() => {
    const value = route.query.analysis;
    const first = Array.isArray(value) ? value[0] : value;
    return typeof first === "string" && first !== "" ? first : null;
  });
  const selectedId = computed(
    () => analysisParam.value ?? list.value[0]?.id ?? null,
  );
  const isLatest = computed(
    () =>
      selectedId.value === null ||
      list.value.length === 0 ||
      list.value[0]?.id === selectedId.value,
  );

  const state = computed<ComparisonViewState>(() => {
    if (
      listState.value === "failed" ||
      comparisonFailed.value ||
      pollFailed.value
    ) {
      return "error";
    }
    if (listState.value === "loading") return "loading";
    if (selectedId.value === null) return "empty";
    const current = comparison.value;
    if (current === null || current.id !== selectedId.value) return "loading";
    if (current.status === "running") return "running";
    return current.status === "failed" ? "failed" : "ready";
  });

  /* ---- Requests: only the newest answer of each kind is kept ---- */
  let disposed = false;
  let listTicket = 0;
  let loadTicket = 0;
  let positionsTicket = 0;
  /** The id whose positions were asked for. */
  let positionsFor: string | null = null;
  /** The id being, or last, loaded as the comparison. */
  let shownId: string | null = null;
  /** The id whose full word list was loaded: a reload asks for it again. */
  let allTermsFor: string | null = null;

  async function fetchList() {
    const ticket = ++listTicket;
    try {
      const answer = await $fetch<{
        items: PageComparisonListItemDto[];
        nextBefore: string | null;
      }>(`${listUrl}?limit=50`, { headers });
      if (ticket !== listTicket || disposed) return;
      list.value = answer.items;
      listState.value = "ready";
    } catch {
      if (ticket !== listTicket || disposed) return;
      listState.value = "failed";
    }
  }

  async function loadPositions(id: string) {
    /* The weeks of another analysis do not belong to this one. */
    if (positionsFor !== id) positions.value = null;
    positionsFor = id;
    const ticket = ++positionsTicket;
    positionsState.value = "loading";
    try {
      const answer = await $fetch<ComparisonPositionHistoryDto>(
        `${itemUrl(id)}/positions`,
        { headers },
      );
      if (ticket !== positionsTicket || disposed) return;
      positions.value = answer;
      positionsState.value = "ready";
    } catch {
      if (ticket !== positionsTicket || disposed) return;
      positionsState.value = "failed";
    }
  }

  /* ---- Polling ---- */
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pollTicket = 0;
  let delay = POLL_START_MS;
  let failures = 0;

  const hidden = () => typeof document !== "undefined" && document.hidden;

  function stopPolling() {
    clearTimeout(timer);
    timer = undefined;
    polling.value = false;
  }

  /* The run deadline counts from the start; a queued run only has the
     server's own queue limit. */
  const overdue = (cmp: PageComparisonDto) => {
    const started = cmp.startedAt !== null;
    const since = Date.parse(started ? cmp.startedAt! : cmp.createdAt);
    return (
      Number.isFinite(since) &&
      Date.now() - since >
        (started ? RUN_DEADLINE_MS + RUN_GRACE_MS : QUEUE_WAIT_MS)
    );
  };

  function schedulePoll() {
    clearTimeout(timer);
    timer = undefined;
    if (disposed || import.meta.server) return;
    const current = comparison.value;
    if (!current || current.status !== "running") {
      polling.value = false;
      return;
    }
    if (overdue(current)) {
      stopPolling();
      pollFailed.value = true;
      return;
    }
    polling.value = true;
    /* A hidden tab asks again as soon as it is shown. */
    if (hidden()) return;
    const ticket = ++pollTicket;
    timer = setTimeout(() => void poll(ticket), delay);
  }

  async function poll(ticket: number) {
    const id = comparison.value?.id;
    if (!id || ticket !== pollTicket || disposed) return;
    try {
      const next = await $fetch<PageComparisonDto>(itemUrl(id), { headers });
      if (ticket !== pollTicket || disposed || comparison.value?.id !== id) {
        return;
      }
      failures = 0;
      const before = comparison.value
        ? progressSignature(comparison.value)
        : "";
      comparison.value = next;
      if (next.status !== "running") {
        stopPolling();
        void fetchList();
        return;
      }
      delay =
        progressSignature(next) === before
          ? Math.min(POLL_MAX_MS, Math.round(delay * POLL_BACKOFF))
          : POLL_START_MS;
      schedulePoll();
    } catch {
      if (ticket !== pollTicket || disposed) return;
      failures += 1;
      if (failures >= POLL_FAILURES) {
        stopPolling();
        pollFailed.value = true;
      } else {
        schedulePoll();
      }
    }
  }

  function onVisibility() {
    if (hidden() || disposed) return;
    if (comparison.value?.status !== "running" || pollFailed.value) return;
    clearTimeout(timer);
    const ticket = ++pollTicket;
    void poll(ticket);
  }

  /* ---- The shown comparison ---- */
  async function loadSelected(force = false) {
    const id = selectedId.value;
    if (id === null) {
      shownId = null;
      comparison.value = null;
      stopPolling();
      return;
    }
    if (!force && id === shownId) return;
    shownId = id;
    const ticket = ++loadTicket;
    pollTicket += 1;
    stopPolling();
    pollFailed.value = false;
    comparisonFailed.value = false;
    comparisonLoading.value = true;
    delay = POLL_START_MS;
    failures = 0;
    /* A `?analysis=` that points nowhere useful falls back to the newest. */
    const fromQuery = analysisParam.value === id;
    let dropQuery = false;
    try {
      const next = await $fetch<PageComparisonDto>(
        allTermsFor === id ? `${itemUrl(id)}?terms=all` : itemUrl(id),
        { headers },
      );
      if (ticket !== loadTicket || disposed) return;
      if (fromQuery && next.trackedKeywordId !== trackedId) {
        comparison.value = null;
        dropQuery = true;
      } else {
        comparison.value = next;
        schedulePoll();
      }
    } catch (error) {
      if (ticket !== loadTicket || disposed) return;
      comparison.value = null;
      if (fromQuery && (error as { statusCode?: number })?.statusCode === 404) {
        dropQuery = true;
      } else {
        comparisonFailed.value = true;
      }
    } finally {
      if (ticket === loadTicket) comparisonLoading.value = false;
    }
    if (dropQuery && ticket === loadTicket) {
      shownId = null;
      await select(null);
      return;
    }
    if (ticket === loadTicket && positionsFor !== id) void loadPositions(id);
  }

  /** Lists the analyses again and loads the shown one afresh. */
  async function reload() {
    await fetchList();
    if (listState.value === "failed") return;
    await loadSelected(true);
    const id = selectedId.value;
    if (id !== null && positionsState.value === "failed")
      void loadPositions(id);
  }

  /** Writes `?analysis=`; the newest analysis needs none. */
  async function select(id: string | null) {
    const newest = list.value[0]?.id ?? null;
    const query = { ...route.query };
    if (id === null || id === newest) delete query.analysis;
    else query.analysis = id;
    await navigateTo({ path: route.path, query });
    await nextTick();
    await loadSelected();
  }

  /** The whole word list, in place of the first hundred rows; it is returned too. */
  async function loadAllTerms(): Promise<
    PageComparisonDto["derived"]["terms"] | null
  > {
    const id = comparison.value?.id;
    if (!id) return null;
    const full = await $fetch<PageComparisonDto>(`${itemUrl(id)}?terms=all`, {
      headers,
    });
    if (disposed || comparison.value?.id !== id) return null;
    allTermsFor = id;
    comparison.value = {
      ...comparison.value,
      derived: { ...comparison.value.derived, terms: full.derived.terms },
    };
    return full.derived.terms;
  }

  const reloadPositions = async () => {
    const id = selectedId.value;
    if (id !== null) await loadPositions(id);
  };

  function stop() {
    disposed = true;
    pollTicket += 1;
    stopPolling();
  }

  watch(selectedId, () => void loadSelected());

  onMounted(() => {
    disposed = false;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    void (async () => {
      await fetchList();
      if (listState.value !== "failed") await loadSelected();
    })();
  });
  onBeforeUnmount(() => {
    stop();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
  });

  return {
    list,
    listState,
    selectedId,
    isLatest,
    comparison,
    state,
    polling,
    pollFailed,
    select,
    reload,
    loadAllTerms,
    positions,
    positionsState,
    reloadPositions,
    stop,
  };
}
