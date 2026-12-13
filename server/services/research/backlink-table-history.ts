import { componentLogger } from "#server/infra/logger";
import type { BacklinkResolved } from "#server/services/backlinks/input";
import { translator } from "~~/shared/utils/messages";

import de from "~~/i18n/locales/de";

import type { PreparedTable } from "./backlink-table-input";
import { BACKLINK_RESEARCH_KIND } from "./backlinks";
import { recordSearch } from "./history";

const log = componentLogger("backlinkTables");

function searchLabel(r: BacklinkResolved): string {
  const t = translator(de);
  return [r.target.display, t(`research.target.scope.${r.target.scope}`)].join(
    " · ",
  );
}

/**
 * Records the search once per run with everything the run was charged, a
 * billed failure included. `params` holds the last view (tab, mode, sort,
 * filters, spam switch, page size), which is not part of the identity, so
 * reopening shows exactly what was paid for. A run without `resultRows` is not
 * a view of its own (a row's expansion, "Alle laden" and the fix list, a billed
 * failure): the stored view and row count stay, only the cost is added. The identity is the one of the
 * overview: a table is a view of the same search. The money is spent either
 * way, so a failure here is logged and the answer is still returned without a
 * cuid.
 */
export async function recordTableSearch(
  r: BacklinkResolved,
  prepared: PreparedTable,
  run: {
    costUsd: number;
    resultRows?: number;
    /** The stored answers this run was served by. */
    answerKeys?: (string | null)[];
  },
): Promise<string | null> {
  try {
    const target = {
      host: r.target.host,
      path: r.target.path,
      scope: r.target.scope,
    };
    const row = await recordSearch({
      projectId: r.project.id,
      actor: r.actor,
      kind: BACKLINK_RESEARCH_KIND,
      params: { target, includeSpam: r.includeSpam, view: prepared.view },
      identity: { target },
      label: searchLabel(r),
      ...(run.resultRows === undefined
        ? { keepParams: true }
        : { resultRows: run.resultRows }),
      costUsd: run.costUsd,
      answerKeys: run.answerKeys,
    });
    return row.cuid;
  } catch (error) {
    log.error({ err: error }, "could not record a backlink table search");
    return null;
  }
}
