/*
 * One result page preview: the paid start, opening a stored one and polling
 * while the data provider still works on it.
 */
import { nextTick, onBeforeUnmount, ref } from "vue";

import { usePaidAction } from "~/composables/usePaidAction";
import type {
  SerpPreviewDto,
  SerpPreviewEstimateDto,
  SerpPreviewRequestBody,
  StartSerpPreviewDto,
} from "~~/shared/types/serp-preview";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";

/** A preview takes minutes, so asking every ten seconds is enough. */
export const PREVIEW_POLL_MS = 10_000;
/** So many polls in a row may fail before asking stops. */
export const PREVIEW_POLL_FAILURES = 5;

export type PreviewRequest = Pick<
  SerpPreviewRequestBody,
  "keyword" | "locationCode" | "languageCode" | "device" | "depth"
>;

export function useSerpPreviewRun(
  projectId: string,
  request: () => PreviewRequest,
  options: { onStarted?: (preview: SerpPreviewDto) => void } = {},
) {
  const { t } = useI18n();
  const base = `/api/projects/${encodeURIComponent(projectId)}/serp-previews`;

  const preview = ref<SerpPreviewDto | null>(null);
  const loading = ref(false);
  const loadFailed = ref(false);
  /** Set by "Neu abrufen": pay again although a stored result is still fresh. */
  const refresh = ref(false);
  /** A pending preview that could not be asked for again. */
  const pollFailed = ref(false);

  let timer: ReturnType<typeof setTimeout> | undefined;
  /* Only the newest request may set the preview. */
  let latest = 0;
  /* A request still under way at unmount must not start a new timer. */
  let disposed = false;

  function stop() {
    clearTimeout(timer);
  }

  function schedule(cuid: string, ticket: number, failures = 0) {
    stop();
    if (disposed) return;
    timer = setTimeout(async () => {
      try {
        const next = await $fetch<SerpPreviewDto>(`${base}/${cuid}`);
        if (ticket !== latest) return;
        show(next);
      } catch {
        if (ticket !== latest) return;
        if (failures + 1 >= PREVIEW_POLL_FAILURES) pollFailed.value = true;
        else schedule(cuid, ticket, failures + 1);
      }
    }, PREVIEW_POLL_MS);
  }

  function show(next: SerpPreviewDto) {
    if (disposed) return;
    preview.value = next;
    pollFailed.value = false;
    stop();
    if (next.state === "pending") schedule(next.cuid, ++latest);
  }

  /** Asks for the pending preview again; costs nothing. */
  function resumePolling() {
    if (preview.value?.state !== "pending") return;
    pollFailed.value = false;
    schedule(preview.value.cuid, ++latest);
  }

  function clear() {
    latest += 1;
    stop();
    preview.value = null;
    loadFailed.value = false;
    pollFailed.value = false;
  }

  /** Opens a stored preview; costs nothing. */
  async function load(cuid: string) {
    clear();
    const ticket = ++latest;
    loading.value = true;
    try {
      const next = await $fetch<SerpPreviewDto>(`${base}/${cuid}`);
      if (ticket === latest) show(next);
    } catch {
      if (ticket === latest) loadFailed.value = true;
    } finally {
      loading.value = false;
    }
  }

  const paid = usePaidAction({
    projectId,
    input: () => ({
      ...request(),
      ...(refresh.value ? { refresh: true } : {}),
    }),
    estimate: async (body) => {
      const quote = await $fetch<ShownAmounts<SerpPreviewEstimateDto>>(
        `${base}/estimate`,
        { method: "POST", body },
      );
      /* A stored answer posts nothing, so it needs no bar. */
      return quote.cached ? { ...quote, units: 0 } : quote;
    },
    run: (body, consent) =>
      $fetch<StartSerpPreviewDto>(base, {
        method: "POST",
        body: {
          ...body,
          ...consent,
        },
      }),
    onDone: (result) => {
      refresh.value = false;
      show(result.preview);
      options.onStarted?.(result.preview);
    },
    errorText: (error) =>
      (error as { statusCode?: number }).statusCode === 429
        ? t("research.serpPreview.tooManyPending")
        : undefined,
  });

  /*
   * The action closes its bar when the input changes, so the bar opens only
   * after that has happened.
   */
  async function start(again = false) {
    paid.cancel();
    refresh.value = again;
    await nextTick();
    await paid.open();
  }

  onBeforeUnmount(() => {
    disposed = true;
    latest += 1;
    stop();
  });

  return {
    preview,
    loading,
    loadFailed,
    pollFailed,
    resumePolling,
    paid,
    start,
    /** "Neu abrufen" */
    renew: () => start(true),
    load,
    show,
    clear,
  };
}
