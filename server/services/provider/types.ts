import type { CostEstimate } from "~~/shared/utils/cost-estimate";
import type {
  ProviderFeatureKey,
  ProviderName,
} from "~~/shared/utils/provider-features";
import type { Actor } from "#server/services/context";

/**
 * Who calls, for which project, for which feature.
 *
 * A user actor (a userId) needs a `projectCuid`; the project is resolved through
 * `requireProjectAccess`. A system actor passes `asSystem("<reason>")` and may
 * pass `null` for account-level work that belongs to no project.
 */
export type ProviderCallContext = {
  actor: Actor;
  projectCuid: string | null;
  feature: ProviderFeatureKey;
};

export type ProviderCallOptions = {
  /**
   * The caller's ceiling. A call whose estimated worst case is above it is
   * refused with `cost_above_max` before anything is sent.
   */
  maxCostUsd?: number;
  /** `refresh` skips the cache lookup and overwrites the stored answer. */
  cache?: "use" | "refresh";
  /**
   * Called right before the request leaves. A failure without this call sent
   * nothing and cost nothing.
   */
  onSend?: () => void;
};

export type ProviderEstimateOptions = {
  /** `refresh` skips the cache lookup and prices an uncached call. */
  cache?: "use" | "refresh";
};

export type ProviderCallResult<D> = {
  data: D;
  /** What this call cost the provider account. Zero for a cache hit. */
  costUsd: number;
  cached: boolean;
  fetchedAt: Date;
  ledgerEntryId: number;
  /**
   * Key of the stored answer, so a research search can keep it readable
   * (`linkSearchAnswers`). Null when nothing is stored.
   */
  answerKey: string | null;
};

type ProviderAnswerRead<D> = {
  data: D;
  /** What the answer cost when it was fetched. */
  costUsd: number;
  fetchedAt: Date;
  expiresAt: Date;
  /** See `ProviderCallResult.answerKey`. */
  answerKey: string | null;
};

/**
 * What `peek` finds in the cache: an answer a request would get for free.
 * Never stale, which is why a `ProviderStoredResult` does not fit here.
 */
export type ProviderCachedResult<D> = ProviderAnswerRead<D> & {
  stale?: false;
};

/**
 * What `peek` with `allowExpired` finds: the stored answer, which may be past
 * its lifetime. For showing a paid result again, never for deciding a price.
 */
export type ProviderStoredResult<D> = ProviderAnswerRead<D> & {
  stale: boolean;
};

export type ProviderPeekOptions = { allowExpired: true };

/** The estimate of RANKH-43, plus whether the answer would come from the cache. */
export type ProviderCallEstimate = CostEstimate & { cached: boolean };

/**
 * One kind of paid request. Build it with `defineProviderCall` (calls.ts);
 * nothing else may send a paid request.
 */
export type ProviderCall<P, N, D> = {
  provider: ProviderName;
  endpoint: string;
  method: "GET" | "POST";
  /**
   * One retry, and only when the failure cannot have been billed: a connection
   * error before any response, or a transient provider error whose answer has
   * cost 0. Never after a timeout.
   */
  repeatable: boolean;
  /** Provider status codes that count as an answer. Default `[20000]`. */
  acceptStatusCodes: readonly number[];
  /** Overrides the transport's default timeout (30 s). */
  timeoutMs?: number;
  /** Fills defaults, trims, lower-cases: what the cache key is built from. */
  normalize(params: P): N;
  /** The request body of a POST. */
  buildBody?(normalized: N): unknown;
  /** The price: expected, worst case, and what it assumes. */
  estimate(normalized: N): CostEstimate;
  /** Reads the stored provider answer. A parser fix therefore applies to cached rows. */
  parse(payload: unknown): D;
  /**
   * Optional step after a billed answer and before it is stored, for free
   * follow-up calls whose result belongs in the cached answer. A failure here
   * keeps the original answer: the money is spent either way.
   */
  refine?(payload: unknown): Promise<unknown>;
};
