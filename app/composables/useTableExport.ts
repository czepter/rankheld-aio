import { downloadFile } from "~/utils/download-file";

/** Downloads or copies a table the server writes. */
export type TableExportRequest = {
  scope: "all" | "selected";
  ids?: Array<string | number>;
  filters: Record<string, unknown>;
  sort?: { key: string; direction: "asc" | "desc" };
};

export type TableExportNotice = {
  key: "copied" | "truncated" | "failed";
  params: Record<string, string>;
};

const fileName = (disposition: string | null) =>
  disposition?.match(/filename="([^"]+)"/)?.[1] ?? "export.csv";

/**
 * `path` replaces `exports/<table>` for a table with its own export route under
 * the project, which then also takes its own body.
 */
export function useTableExport(
  projectId: string,
  table: () => string,
  path?: () => string,
) {
  const { locale } = useI18n();
  const busy = ref(false);
  const notice = ref<TableExportNotice | null>(null);

  async function run(
    format: "csv" | "tsv",
    request: TableExportRequest | Record<string, unknown>,
  ) {
    if (busy.value) return;
    busy.value = true;
    notice.value = null;
    try {
      const answer = $fetch.raw<Blob, string>(
        `/api/projects/${encodeURIComponent(projectId)}/${path?.() ?? `exports/${table()}`}`,
        {
          method: "POST",
          body: { ...request, format, locale: locale.value },
          responseType: "blob",
        },
      );
      // Handed over as a promise, so that the browser still takes the click
      // as the reason for writing the clipboard.
      const copied =
        format === "tsv"
          ? navigator.clipboard.write([
              new ClipboardItem({
                "text/plain": answer.then(
                  async (response) =>
                    new Blob([await response._data!.text()], {
                      type: "text/plain",
                    }),
                ),
              }),
            ])
          : null;
      const response = await answer;
      if (copied) {
        await copied;
        notice.value = { key: "copied", params: {} };
      } else {
        // The blob keeps the byte order mark a text read would drop.
        downloadFile(
          response._data!,
          fileName(response.headers.get("content-disposition")),
        );
      }
      if (response.headers.get("x-export-truncated") === "true") {
        notice.value = {
          key: "truncated",
          params: {
            rows: response.headers.get("x-export-rows") ?? "",
            total: response.headers.get("x-export-total") ?? "",
          },
        };
      }
    } catch {
      notice.value = { key: "failed", params: {} };
    } finally {
      busy.value = false;
    }
  }

  return { busy, notice, run };
}
