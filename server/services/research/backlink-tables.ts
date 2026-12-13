import {
  forOwner,
  hideEstimate,
  agreedCeiling,
} from "#server/services/spend/owner-amounts";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  billedUsdOf,
  translateBacklinkFailure,
} from "#server/services/backlinks/gate";
import {
  resolveBacklinkRequest,
  shownUsd,
  type BacklinkResolved,
} from "#server/services/backlinks/input";
import { isOwnDomainOrBelow } from "#server/services/backlinks/own-domain";
import type {
  ProviderCallEstimate,
  ProviderCallResult,
} from "#server/services/provider/types";
import type {
  BacklinkAnyTableInput,
  BacklinkDomainRow,
  BacklinkDomainsInput,
  BacklinkDomainsResult,
  BacklinkExportTable,
  BacklinkLinkRow,
  BacklinkLinksInput,
  BacklinkLinksResult,
  BacklinkLoadAllEstimate,
  BacklinkPageRow,
  BacklinkPagesInput,
  BacklinkPagesResult,
  BacklinkTableEstimateKind,
  BacklinkTablePage,
} from "~~/shared/types/backlink-tables";
import {
  maxBacklinkPage,
  type BacklinkTableName,
} from "~~/shared/utils/backlink-table-limits";

import {
  pageWindow,
  prepareDomains,
  prepareLinks,
  preparePages,
  prepareTable,
  type BacklinkTableCallOptions,
  type BacklinkTableData,
  type BacklinkTableRow,
  type PreparedTable,
} from "./backlink-table-input";
import { estimateLoadAll, resolveLoadAll } from "./backlink-load-all";
import { keepBacklinkAnswers } from "./backlinks";
import { recordTableSearch } from "./backlink-table-history";

function page<Row extends BacklinkTableRow>(
  r: BacklinkResolved,
  prepared: PreparedTable,
  source: {
    data: BacklinkTableData;
    costUsd: number;
    cached: boolean;
    fetchedAt: Date;
    stale?: boolean;
  },
  searchCuid: string | null,
): BacklinkTablePage<Row> {
  return {
    target: {
      host: r.target.host,
      path: r.target.path,
      scope: r.target.scope,
      display: r.target.display,
    },
    rows: source.data.rows as Row[],
    total: source.data.total,
    page: prepared.page,
    pageSize: prepared.pageSize,
    maxPage: maxBacklinkPage(prepared.pageSize),
    spamFiltered: !r.includeSpam,
    costUsd: shownUsd(r, source.costUsd),
    cached: source.cached,
    fetchedAt: source.fetchedAt.toISOString(),
    stale: source.stale ?? false,
    searchCuid,
  };
}

/** One page of one table, paid for, recorded and shaped. A billed failure is recorded too. */
async function runPage(
  r: BacklinkResolved,
  prepared: PreparedTable,
  options: BacklinkTableCallOptions,
): Promise<BacklinkTablePage<BacklinkTableRow>> {
  const maxCostUsd = await agreedCeiling(r.actor, options, () =>
    prepared.estimate(r.ctx, pageWindow(prepared)),
  );
  let result: ProviderCallResult<BacklinkTableData>;
  try {
    result = await prepared.call(r.ctx, pageWindow(prepared), { maxCostUsd });
  } catch (error) {
    // What a billed failure was charged is part of the search's cost.
    const billed = billedUsdOf(error);
    if (billed > 0) {
      // Nothing to read back: the saved view stays the one that can be reopened.
      await recordTableSearch(r, prepared, { costUsd: billed });
    }
    const refusal = translateBacklinkFailure(error);
    throw r.showAmounts ? refusal : forOwner(refusal, false);
  }
  // The expansion of a row is a detail of the table, not the view to reopen.
  const searchCuid = await recordTableSearch(r, prepared, {
    costUsd: result.costUsd,
    answerKeys: [result.answerKey],
    ...(prepared.sourceDomain === null
      ? { resultRows: result.data.total ?? result.data.rows.length }
      : {}),
  });
  return page(r, prepared, result, searchCuid);
}

/**
 * One page of the links to the target, sorted, filtered and paged at the
 * provider. "Eine je Domain" returns the strongest link of each linking
 * domain; `sourceDomain` lists every link of one domain (the expansion of a
 * row). A request above `maxCostUsd` is 422 `cost_above_max`, a project over
 * its limit 402 `spend_limit_reached`; nothing is sent in either case.
 */
export async function listBacklinks(
  actor: Actor,
  projectCuid: string,
  input: BacklinkLinksInput,
  options: BacklinkTableCallOptions = {},
): Promise<BacklinkLinksResult> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  const prepared = prepareLinks(r, input);
  const answer = (await runPage(
    r,
    prepared,
    options,
  )) as BacklinkTablePage<BacklinkLinkRow>;
  return {
    ...answer,
    mode: prepared.mode!,
    sourceDomain: prepared.sourceDomain,
    sourceRootDomain: prepared.sourceRootDomain,
  };
}

/** One page of the domains that link to the target. */
export async function listReferringDomains(
  actor: Actor,
  projectCuid: string,
  input: BacklinkDomainsInput,
  options: BacklinkTableCallOptions = {},
): Promise<BacklinkDomainsResult> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  const prepared = prepareDomains(r, input);
  return (await runPage(
    r,
    prepared,
    options,
  )) as BacklinkTablePage<BacklinkDomainRow>;
}

/**
 * One page of the most linked pages of a domain, with the HTTP status the
 * provider last saw. Not available for a single address (400
 * `scope_not_supported`).
 */
export async function listLinkedPages(
  actor: Actor,
  projectCuid: string,
  input: BacklinkPagesInput,
  options: BacklinkTableCallOptions = {},
): Promise<BacklinkPagesResult> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  const prepared = preparePages(r, input);
  const answer = (await runPage(
    r,
    prepared,
    options,
  )) as BacklinkTablePage<BacklinkPageRow>;
  return {
    ...answer,
    isOwnDomain: isOwnDomainOrBelow(r.project, r.target.host),
  };
}

// ---------------------------------------------------------------------------
// Estimate and reopen

export type BacklinkTableEstimateInput = BacklinkAnyTableInput & {
  kind: BacklinkTableEstimateKind;
  /** `load_all`: the table the run reads (`broken_pages` is the fix list). */
  table?: BacklinkExportTable;
  /** `load_all`: the rows the user confirmed, usually the total of the loaded view. */
  rows?: number;
};

const KIND_TABLE: Record<
  Exclude<BacklinkTableEstimateKind, "load_all">,
  BacklinkTableName
> = {
  links: "links",
  referring_domains: "referring_domains",
  pages: "pages",
};

/**
 * What a table request would cost: no provider call and no write. 0 when the
 * cache would answer, marked `cached`. Validates exactly like the call itself,
 * so an estimate for a request the call would refuse is refused too.
 */
export async function estimateBacklinkTableRequest(
  actor: Actor,
  projectCuid: string,
  input: BacklinkTableEstimateInput,
): Promise<
  ShownAmounts<ProviderCallEstimate> | ShownAmounts<BacklinkLoadAllEstimate>
> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  if (input.kind === "load_all") {
    return hideEstimate(
      await estimateLoadAll(r, resolveLoadAll(r, input)),
      r.showAmounts,
    );
  }
  const table = KIND_TABLE[input.kind];
  if (!table) {
    throw new ServiceError(400, "Unknown kind of estimate", {
      code: "invalid_kind",
    });
  }
  const prepared = prepareTable(r, table, input);
  const window = pageWindow(prepared);
  const estimate = await prepared.estimate(r.ctx, window);
  // A retry held back after a billed failure is not sent: say so.
  if (!estimate.cached && (await prepared.blocked(r.ctx, window))) {
    return hideEstimate(
      {
        ...estimate,
        assumptions: [
          ...estimate.assumptions,
          { key: "retryBlocked" as const },
        ],
      },
      r.showAmounts,
    );
  }
  return hideEstimate(estimate, r.showAmounts);
}

/**
 * Reopens a loaded page from what was paid for, also after its cache time (then
 * `stale`): reads stored answers only (`peek`), so it makes no request, writes
 * no ledger entry, needs no credentials and never pays. A page that is not
 * stored any more is 409 `result_expired`.
 */
export async function reopenBacklinkTable(
  actor: Actor,
  projectCuid: string,
  table: BacklinkTableName,
  input: BacklinkAnyTableInput,
): Promise<BacklinkTablePage<BacklinkTableRow>> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  const prepared = prepareTable(r, table, input);
  const hit = await prepared.peek(r.ctx, pageWindow(prepared), {
    allowExpired: true,
  });
  if (!hit) {
    throw new ServiceError(409, "The loaded page has expired; load it again", {
      code: "result_expired",
      page: prepared.page,
    });
  }
  const searchCuid = await keepBacklinkAnswers(r, [hit.answerKey], {
    touch: true,
  });
  // Reading costs nothing now; what the page cost when it was paid for is not this request's charge.
  const answer = page(
    r,
    prepared,
    {
      data: hit.data,
      costUsd: 0,
      cached: true,
      fetchedAt: hit.fetchedAt,
      stale: hit.stale,
    },
    searchCuid,
  );
  if (table === "pages") {
    return {
      ...answer,
      isOwnDomain: isOwnDomainOrBelow(r.project, r.target.host),
    } as BacklinkTablePage<BacklinkTableRow>;
  }
  if (table === "links") {
    return {
      ...answer,
      mode: prepared.mode,
      sourceDomain: prepared.sourceDomain,
      sourceRootDomain: prepared.sourceRootDomain,
    } as BacklinkTablePage<BacklinkTableRow>;
  }
  return answer;
}
