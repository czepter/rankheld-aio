import {
  callProvider,
  estimateProviderCall,
  isProviderCallBlocked,
  peekProviderCall,
} from "./gateway";

import type {
  ProviderCachedResult,
  ProviderCall,
  ProviderCallContext,
  ProviderCallEstimate,
  ProviderCallOptions,
  ProviderCallResult,
  ProviderEstimateOptions,
  ProviderPeekOptions,
  ProviderStoredResult,
} from "./types";

/**
 * The cached answer, or null. Reads only: never pays, writes no ledger entry.
 * A stale answer comes only with `allowExpired`, and then as another type.
 */
export type PeekFunction<P, D> = {
  (
    ctx: ProviderCallContext,
    params: P,
  ): Promise<ProviderCachedResult<D> | null>;
  (
    ctx: ProviderCallContext,
    params: P,
    options: ProviderPeekOptions,
  ): Promise<ProviderStoredResult<D> | null>;
};

/**
 * A paid call type, as one exported function.
 *
 *   export const fetchKeywordSuggestions = defineProviderCall({ ... });
 *   const result = await fetchKeywordSuggestions(ctx, { seed: "hochzeit" });
 *   const price = await fetchKeywordSuggestions.estimate(ctx, { seed: "hochzeit" });
 *
 * Feature tasks add their definitions under
 * `server/services/provider/calls/<area>.ts`. A definition decides what a
 * request looks like, what it costs and how its answer is read; the gateway
 * (gateway.ts) does everything else: ownership, cache, spend guard, request,
 * ledger. Nothing outside the gateway may send a paid request.
 */
export type ProviderCallFunction<P, D> = {
  (
    ctx: ProviderCallContext,
    params: P,
    options?: ProviderCallOptions,
  ): Promise<ProviderCallResult<D>>;
  /** What the call would cost now; 0 when the cache would answer (unless `cache: "refresh"`). */
  estimate(
    ctx: ProviderCallContext,
    params: P,
    options?: ProviderEstimateOptions,
  ): Promise<ProviderCallEstimate>;
  /** See `PeekFunction`. */
  peek: PeekFunction<P, D>;
  /**
   * An identical request may still be billed (it timed out or failed after the
   * provider may have charged), so a call now is refused for a few minutes.
   * Reads only.
   */
  blocked(ctx: ProviderCallContext, params: P): Promise<boolean>;
};

export type ProviderCallDefinition<P, N, D> = Omit<
  ProviderCall<P, N, D>,
  "method" | "acceptStatusCodes"
> & {
  method?: "GET" | "POST";
  acceptStatusCodes?: readonly number[];
};

export const DEFAULT_ACCEPTED_STATUS_CODES = [20000] as const;

export function defineProviderCall<P, N, D>(
  definition: ProviderCallDefinition<P, N, D>,
): ProviderCallFunction<P, D> {
  const call: ProviderCall<P, N, D> = {
    ...definition,
    method: definition.method ?? "POST",
    acceptStatusCodes:
      definition.acceptStatusCodes ?? DEFAULT_ACCEPTED_STATUS_CODES,
  };
  const run = ((ctx, params, options) =>
    callProvider(ctx, call, params, options)) as ProviderCallFunction<P, D>;
  run.estimate = (ctx, params, options) =>
    estimateProviderCall(ctx, call, params, options);
  run.peek = ((ctx, params, options?: ProviderPeekOptions) =>
    options
      ? peekProviderCall(ctx, call, params, options)
      : peekProviderCall(ctx, call, params)) as PeekFunction<P, D>;
  run.blocked = (ctx, params) => isProviderCallBlocked(ctx, call, params);
  return run;
}
