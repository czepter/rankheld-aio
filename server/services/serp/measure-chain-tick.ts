import { createId } from "@paralleldrive/cuid2";

import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpMeasurementChainRepo from "#server/repositories/serp-measurement-chain.repo";
import * as serpMeasurementQueryRepo from "#server/repositories/serp-measurement-query.repo";
import { componentLogger } from "#server/infra/logger";
import { captureError } from "#server/infra/sentry";
import { importSerpResult } from "#server/services/serp/import";
import {
  applyChainStep,
  loadChainContext,
  sendChainQueries,
  type OutgoingChainQuery,
} from "#server/services/serp/measure-chain";
import { announceMeasurementToProjects } from "#server/services/serp/measurement";
import { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";
import { BE_SURE_TICK_SLACK_MS } from "~~/shared/utils/serp-measure-mode";

const log = componentLogger("serpMeasureChainTick");

/** Oldest first; whatever is left over is simply due again next tick. */
const MAX_CHAINS_PER_TICK = 500;

export type SerpMeasureChainTickResult = {
  due: number;
  polled: number;
  dispatched: number;
  finalized: number;
  failures: number;
};

/**
 * One tick over every chain whose next check is due: fetch what is still open,
 * decide, and send the next queries in batches. Idempotent, so a restart or an
 * overlapping tick costs nothing: a chain another tick holds is skipped, and a
 * query slot is reserved in the same transaction that decides to send it.
 */
export async function advanceDueChains(): Promise<SerpMeasureChainTickResult> {
  const dueChains = await serpMeasurementChainRepo.listDueChains(
    new Date(Date.now() + BE_SURE_TICK_SLACK_MS),
    MAX_CHAINS_PER_TICK,
  );
  const result: SerpMeasureChainTickResult = {
    due: dueChains.length,
    polled: 0,
    dispatched: 0,
    finalized: 0,
    failures: 0,
  };
  if (dueChains.length === 0) return result;

  const provider = new DataForSeoSerpProvider();
  const drafts: Omit<OutgoingChainQuery, "unit">[] = [];
  const unitIdByChain = new Map(
    dueChains.map((chain) => [chain.id, chain.serpKeywordId]),
  );

  for (const { id: chainId, serpKeywordId } of dueChains) {
    try {
      const open = await serpMeasurementQueryRepo.listOpenWithTaskId(chainId);
      for (const query of open) {
        result.polled += 1;
        try {
          const payload = await provider.fetchSerpTaskResult(
            query.providerTaskId,
          );
          await importSerpResult(payload, JSON.stringify(payload));
        } catch (error) {
          // One unreachable task must not hold up the rest of the tick. The
          // chain just looks again next time and ends at its deadline at worst.
          result.failures += 1;
          reportFailure(error, chainId);
        }
      }

      const context = await loadChainContext(serpKeywordId);
      const step = await serpMeasurementChainRepo.withLockedChain(
        chainId,
        async ({ chain, tx }) =>
          chain.state === "collecting"
            ? applyChainStep(chain, context, tx, "tick")
            : { finalized: null, dispatch: null },
        { skipLocked: true },
      );
      if (step?.finalized) {
        result.finalized += 1;
        await announceMeasurementToProjects(step.finalized);
      }
      if (step?.dispatch) drafts.push(step.dispatch);
    } catch (error) {
      result.failures += 1;
      reportFailure(error, chainId);
    }
  }

  if (drafts.length > 0) {
    const units = await serpKeywordRepo.findByIds([
      ...new Set(drafts.map((draft) => unitIdByChain.get(draft.chainId)!)),
    ]);
    const unitById = new Map(units.map((unit) => [unit.id, unit]));
    const outgoing = drafts.flatMap((draft) => {
      const unit = unitById.get(unitIdByChain.get(draft.chainId)!);
      return unit ? [{ ...draft, unit }] : [];
    });
    const { accepted } = await sendChainQueries(outgoing, provider, createId());
    result.dispatched = accepted.length;
  }

  return result;
}

function reportFailure(error: unknown, chainId: number): void {
  log.error({ err: error, chainId }, "advancing a measure chain failed");
  captureError(error, {
    tags: { queue: "serp-measure-chain", chainId },
  });
}
