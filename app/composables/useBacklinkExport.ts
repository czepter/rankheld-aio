/**
 * The export of the backlink tables. The loaded rows are free; loading every
 * row first is a paid action with its own confirm bar.
 */
import { nextTick, reactive, ref, shallowRef } from "vue";

import { usePaidAction } from "~/composables/usePaidAction";
import type { PaidEstimate } from "~/composables/usePaidAction";
import { downloadFile } from "~/utils/download-file";
import { failureOf, failureText, tableBody } from "~/utils/backlinks-view";
import type { BacklinkTarget, BacklinkView } from "~/utils/backlinks-view";
import type { BacklinkExportTable } from "~~/shared/types/backlink-tables";

type Request = {
  table: BacklinkExportTable;
  target: BacklinkTarget;
  view: BacklinkView;
};

export type LoadAllQuote = PaidEstimate & { rows: number };

export type ExportNotice =
  | { kind: "incomplete"; rows: string; total: string; stop: string }
  | { kind: "failed"; key: string; params?: Record<string, unknown> };

/** The fix list is the server's own view of the top pages; it takes no filters. */
function body({ table, target, view }: Request) {
  return {
    table,
    ...(table === "broken_pages"
      ? { ...target, includeSpam: view.includeSpam }
      : tableBody(target, view)),
  };
}

const fileName = (disposition: string | null) =>
  disposition?.match(/filename="([^"]+)"/)?.[1] ?? "export.csv";

export function useBacklinkExport(projectId: string) {
  const { locale } = useI18n();
  const url = `/api/projects/${encodeURIComponent(projectId)}/research/backlinks`;

  const busy = ref(false);
  const notice = ref<ExportNotice | null>(null);
  const request = shallowRef<Request | null>(null);
  let quotedRows = 0;

  async function download(payload: Record<string, unknown>) {
    const response = await $fetch.raw<Blob, string>(`${url}/tables/export`, {
      method: "POST",
      body: { ...payload, format: "csv", locale: locale.value },
      responseType: "blob",
    });
    downloadFile(
      response._data!,
      fileName(response.headers.get("content-disposition")),
    );
    if (response.headers.get("x-export-truncated") === "true") {
      notice.value = {
        kind: "incomplete",
        rows: response.headers.get("x-export-rows") ?? "",
        total: response.headers.get("x-export-total") ?? "",
        stop: response.headers.get("x-export-stop") ?? "",
      };
    }
  }

  /** The pages already loaded for this view. Free. */
  async function loaded(
    table: BacklinkExportTable,
    target: BacklinkTarget,
    view: BacklinkView,
    pages: number[],
  ) {
    if (busy.value) return;
    busy.value = true;
    notice.value = null;
    try {
      await download({
        ...body({ table, target, view }),
        load: "loaded",
        pages,
      });
    } catch (error) {
      const text = failureText(await failureOf(error));
      notice.value = {
        kind: "failed",
        key: text?.key ?? "research.backlinks.error.export",
        params: text?.params,
      };
    } finally {
      busy.value = false;
    }
  }

  const paid = usePaidAction<Request, LoadAllQuote, unknown>({
    projectId,
    input: () => request.value!,
    estimate: async (input) => {
      const { table, ...view } = body(input);
      const quote = await $fetch<LoadAllQuote>(`${url}/estimate`, {
        method: "POST",
        body: { kind: "load_all", table, ...view },
      });
      quotedRows = quote.rows;
      return quote;
    },
    run: (input, consent) =>
      download({
        ...body(input),
        load: "all",
        ...(quotedRows > 0 ? { rows: quotedRows } : {}),
        ...consent,
      }),
  });

  /** What loading every row would cost at most, for the menu. Free to ask. */
  const ceiling = ref<number | null>(null);
  async function quote(
    table: BacklinkExportTable,
    target: BacklinkTarget,
    view: BacklinkView,
  ) {
    ceiling.value = null;
    const { table: name, ...rest } = body({ table, target, view });
    try {
      const answer = await $fetch<LoadAllQuote>(`${url}/estimate`, {
        method: "POST",
        body: { kind: "load_all", table: name, ...rest },
      });
      ceiling.value = answer.maxUsd;
    } catch {
      /* The entry stays without a price; the confirm bar asks again. */
    }
  }

  /** Prices loading every row, then loads and downloads. */
  async function all(
    table: BacklinkExportTable,
    target: BacklinkTarget,
    view: BacklinkView,
  ) {
    notice.value = null;
    request.value = { table, target, view };
    await nextTick();
    await paid.open();
  }

  function reset() {
    paid.cancel();
    request.value = null;
    notice.value = null;
    ceiling.value = null;
  }

  return reactive({
    busy,
    notice,
    request,
    ceiling,
    paid,
    loaded,
    quote,
    all,
    reset,
  });
}

export type BacklinkExport = ReturnType<typeof useBacklinkExport>;
