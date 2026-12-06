/** The exportable tables of a site audit. */

import { findingValueText } from "../utils/audit-finding-text";
import type { Translate } from "../utils/messages";
import type { ExportColumn, ExportTable } from "../utils/table-export";

import type { AuditFindingDto, AuditPageDto } from "../types/audit";

const column = <Row>(
  key: string,
  type: ExportColumn<Row>["type"],
  value: ExportColumn<Row>["value"],
): ExportColumn<Row> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

/** `t` words the cells, in the language the headings are in. */
export const auditIssuesTable = (
  t: Translate,
): ExportTable<AuditFindingDto> => ({
  key: "audit-issues",
  columns: [
    column("severity", "text", (row) => t(`audit.severity.${row.severity}`)),
    column("checkId", "text", (row) => row.checkId),
    column("check", "text", (row) => t(`audit.checks.${row.checkId}.title`)),
    column("url", "url", (row) => row.url),
    column("details", "text", (row) =>
      findingValueText(row.checkId, row.value, t),
    ),
    column("fix", "text", (row) => t(`audit.checks.${row.checkId}.fix`)),
    column("clicks28d", "integer", (row) => row.clicks28d),
    column("change", "text", (row) =>
      row.change ? t(`audit.change.${row.change}`) : null,
    ),
  ],
});

export const auditPagesTable = (t: Translate): ExportTable<AuditPageDto> => ({
  key: "audit-pages",
  columns: [
    column("url", "url", (row) => row.url),
    column("status", "integer", (row) => row.statusCode),
    column("result", "text", (row) => t(`audit.result.${row.crawlResult}`)),
    column("title", "text", (row) => row.title),
    column("h1", "integer", (row) => row.h1Count),
    column("words", "integer", (row) => row.wordCount),
    column("images", "integer", (row) => row.imageCount),
    column("imagesMissingAlt", "integer", (row) => row.imagesMissingAlt),
    column("responseTimeMs", "integer", (row) => row.responseTimeMs),
    column("clicks28d", "integer", (row) => row.clicks28d),
    column("canonical", "url", (row) => row.canonicalUrl),
    column("metaRobots", "text", (row) => row.metaRobots),
    column("clickDepth", "integer", (row) => row.clickDepth),
    column("inboundLinks", "integer", (row) => row.inboundInternalLinks),
  ],
});
