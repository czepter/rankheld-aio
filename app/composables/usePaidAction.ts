/**
 * The one flow of every paid button: ask for the price, show it, run with what
 * the user agreed to. Pair it with `<AppPaidActionConfirm :action="paid">`,
 * which documents the usage.
 */
import { computed, reactive, ref, watch } from "vue";

import { useProjectSpend } from "~/composables/useProjectSpend";
import { quotaErrorText } from "~/utils/quota-error";
import type { CostAssumption } from "~~/shared/utils/cost-estimate";
import type { ProjectSpend, SpendScope } from "~~/shared/types/spend";

/** What every estimate route answers, with more fields per feature. */
export type PaidEstimate = {
  /** Null when the owner may not see amounts. */
  expectedUsd: number | null;
  maxUsd: number | null;
  units?: number;
  assumptions?: CostAssumption[];
  pricesAsOf?: string | null;
  /** An identical request is held back for a few minutes. */
  blocked?: boolean;
};

/**
 * Goes into the body of the paid request: the shown ceiling, or without
 * visible amounts `confirmed: true`.
 */
export type CostConsent = { maxCostUsd?: number; confirmed?: true };

export type PaidPhase =
  | "closed"
  | "estimating"
  | "ready"
  | "running"
  | "estimateFailed"
  | "failed"
  | "limit";

/** Why the project cannot, or soon cannot, start a paid action. */
export type LimitNotice =
  | {
      kind: "projectMonth";
      spentUsd: number | null;
      limitUsd: number | null;
      endsOn: string | null;
    }
  /** At the share kept for scheduled checks. */
  | { kind: "ownOrders"; percent: number }
  /** This request no longer fits under the limit. */
  | {
      kind: "doesNotFit";
      spentUsd: number | null;
      limitUsd: number | null;
      ceilingUsd: number | null;
    }
  | { kind: "instanceDay" }
  | { kind: "instanceMonth" }
  /**
   * The owner's monthly cap. Without `reached`, planned rankings go on.
   * `tooSmall`: no task fits even an empty month, "used up" would be wrong.
   */
  | {
      kind: "accountMonth";
      reached: boolean;
      resumesOn: string | null;
      tooSmall?: boolean;
    }
  /**
   * The account's limit is too small for this request: a new month would be no
   * different. Also a member reads this, so it names no account.
   */
  | { kind: "accountTooSmall" };

export type SpendWarning = {
  spentUsd: number;
  limitUsd: number;
  ceilingUsd: number;
};

export type PaidActionOptions<I, E extends PaidEstimate, R> = {
  projectId: string;
  /**
   * The write buys nothing by itself, it changes what the nightly checks cost.
   * Spend limits do not stop it, so no limit note is shown.
   */
  scheduleOnly?: boolean;
  /**
   * What is priced and then bought. It is read once when the bar opens, and
   * the bar closes when it changes while open: a price never outlives it.
   */
  input?: () => I;
  /** The estimate route. No money is spent here. */
  estimate: (input: I) => Promise<E>;
  /** The paid route: spread `consent` into the body. */
  run: (input: I, consent: CostConsent) => Promise<R>;
  /** `free`: nothing had to be bought, so no price was shown. */
  onDone?: (
    result: R,
    info: { free: boolean; estimate: E },
  ) => void | Promise<void>;
  /** A sentence for a failure the feature knows better, else undefined. */
  errorText?: (error: unknown) => string | undefined;
};

type ErrorFacts = {
  status?: number;
  code?: string;
  scope?: SpendScope;
  resumesOn?: string | null;
};

/** `$fetch` carries the server's `data.code`; a file download carries a Blob. */
async function errorFacts(error: unknown): Promise<ErrorFacts> {
  const failure = error as { statusCode?: number; data?: unknown };
  let body = failure?.data;
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    try {
      body = JSON.parse(await body.text());
    } catch {
      body = undefined;
    }
  }
  const data = (body as { data?: ErrorFacts } | undefined)?.data;
  return {
    status: failure?.statusCode,
    code: data?.code,
    scope: data?.scope,
    resumesOn: data?.resumesOn,
  };
}

const ceilingOf = (spend: ProjectSpend) =>
  spend.monthLimitUsd === null
    ? null
    : (spend.monthLimitUsd * spend.adhocCeilingPercent) / 100;

function monthNotice(spend: ProjectSpend): LimitNotice {
  return {
    kind: "projectMonth",
    spentUsd: spend.monthSpentUsd,
    limitUsd: spend.monthLimitUsd,
    endsOn: spend.limitEndsOn,
  };
}

/** What is already known to block, before anything is priced. */
function standingNotice(spend: ProjectSpend | null): LimitNotice | null {
  if (!spend) return null;
  if (spend.state === "reached") {
    if (spend.scope === "instance_day") return { kind: "instanceDay" };
    if (spend.scope === "instance_month") return { kind: "instanceMonth" };
    if (spend.scope === "account_month") {
      return {
        kind: "accountMonth",
        reached: true,
        resumesOn: spend.limitEndsOn,
        tooSmall: spend.accountTooSmall,
      };
    }
    return monthNotice(spend);
  }
  if (spend.accountFreeUsedUp) {
    return {
      kind: "accountMonth",
      reached: false,
      resumesOn: spend.accountFreeUsedUp.resumesOn,
    };
  }
  const ceiling = ceilingOf(spend);
  if (
    ceiling !== null &&
    spend.monthSpentUsd !== null &&
    spend.monthSpentUsd >= ceiling
  ) {
    return { kind: "ownOrders", percent: spend.adhocCeilingPercent };
  }
  return null;
}

/**
 * What blocks a project's paid buttons right now, the `blocked` of every
 * `usePaidAction` of that project. For one note that stands for several
 * buttons (`AppAiVisibilityLimitNote`).
 */
export function useStandingLimit(projectId: string) {
  const { data } = useProjectSpend(projectId);
  return computed(() => standingNotice(data.value ?? null));
}

export function usePaidAction<I, E extends PaidEstimate, R>(
  options: PaidActionOptions<I, E, R>,
) {
  const { data: spend, refresh: refreshSpend } = useProjectSpend(
    options.projectId,
  );
  const { t } = useI18n();

  const phase = ref<PaidPhase>("closed");
  const estimate = ref<E | null>(null);
  /** Set after a refusal because the price rose; `previousUsd` may be null. */
  const priceChange = ref<{ previousUsd: number | null } | null>(null);
  /** The scope the server refused with. */
  const refused = ref<SpendScope | null>(null);
  const refusedResumesOn = ref<string | null>(null);
  const error = ref<string | null>(null);

  let priced: I;
  /* Only the newest estimate may set the state. */
  let latest = 0;

  const standing = computed(() =>
    options.scheduleOnly ? null : standingNotice(spend.value ?? null),
  );

  const limit = computed<LimitNotice | null>(() => {
    if (!refused.value) return standing.value;
    /* Before the standing notice: a near project limit is not why it failed. */
    if (refused.value === "account_month") {
      if (standing.value?.kind === "accountMonth") return standing.value;
      /* Without a date waiting does not help (see `accountRefusal`). */
      return refusedResumesOn.value === null
        ? { kind: "accountTooSmall" }
        : {
            kind: "accountMonth",
            reached: false,
            resumesOn: refusedResumesOn.value,
          };
    }
    if (standing.value) return standing.value;
    if (refused.value === "instance_day") return { kind: "instanceDay" };
    if (refused.value === "instance_month") return { kind: "instanceMonth" };
    const now = spend.value;
    return {
      kind: "doesNotFit",
      spentUsd: now?.monthSpentUsd ?? null,
      limitUsd: now?.monthLimitUsd ?? null,
      ceilingUsd: now ? ceilingOf(now) : null,
    };
  });

  const warning = computed<SpendWarning | null>(() => {
    const now = spend.value;
    if (options.scheduleOnly || now?.state !== "warning") return null;
    const ceiling = ceilingOf(now);
    if (ceiling === null || now.monthSpentUsd === null) return null;
    return {
      spentUsd: now.monthSpentUsd,
      limitUsd: now.monthLimitUsd!,
      ceilingUsd: ceiling,
    };
  });

  const isFree = (quote: E) =>
    quote.maxUsd === null ? quote.units === 0 : quote.maxUsd === 0;

  function reset() {
    latest += 1;
    estimate.value = null;
    priceChange.value = null;
    refused.value = null;
    error.value = null;
  }

  function message(failure: unknown, facts: ErrorFacts) {
    const own = quotaErrorText(failure, t) ?? options.errorText?.(failure);
    if (own) return own;
    switch (facts.code) {
      case "provider_rate_limited":
        return t("cost.error.rateLimited");
      case "provider_out_of_balance":
        return t("cost.error.outOfBalance");
      case "provider_not_configured":
        return t("cost.error.notConfigured");
      default:
        return t("cost.error.failed");
    }
  }

  async function refuse({ scope, resumesOn }: ErrorFacts) {
    refused.value = scope ?? "project_month";
    refusedResumesOn.value = resumesOn ?? null;
    await refreshSpend();
    phase.value = "limit";
  }

  /** Prices the current input. Returns the estimate, or null when it failed. */
  async function price(): Promise<E | null> {
    const ticket = ++latest;
    phase.value = "estimating";
    try {
      const quote = await options.estimate(priced);
      if (ticket !== latest) return null;
      estimate.value = quote;
      return quote;
    } catch (failure) {
      const facts = await errorFacts(failure);
      if (ticket !== latest) return null;
      if (facts.code === "spend_limit_reached") {
        await refuse(facts);
        return null;
      }
      error.value = options.errorText?.(failure) ?? null;
      phase.value = "estimateFailed";
      return null;
    }
  }

  async function execute(quote: E, free: boolean) {
    phase.value = "running";
    const consent: CostConsent =
      quote.maxUsd === null
        ? { confirmed: true }
        : { maxCostUsd: quote.maxUsd };
    let result: R;
    try {
      result = await options.run(priced, consent);
    } catch (failure) {
      const facts = await errorFacts(failure);
      if (facts.code === "cost_above_max") {
        const previousUsd = quote.maxUsd;
        const next = await price();
        if (next) {
          priceChange.value = { previousUsd };
          phase.value = "ready";
        }
        return;
      }
      if (facts.code === "spend_limit_reached") {
        await refuse(facts);
        return;
      }
      error.value = message(failure, facts);
      phase.value = "failed";
      return;
    }
    phase.value = "closed";
    void refreshSpend();
    await options.onDone?.(result, { free, estimate: quote });
  }

  /** The paid button's click, and "Erneut versuchen". */
  async function open() {
    if (phase.value === "estimating" || phase.value === "running") return;
    reset();
    priced = options.input?.() as I;
    const quote = await price();
    if (!quote) return;
    /* A cached answer costs nothing: no step, also over a limit. */
    if (isFree(quote)) return execute(quote, true);
    phase.value = limit.value ? "limit" : "ready";
  }

  async function confirm() {
    if (phase.value !== "ready" || !estimate.value) return;
    if (estimate.value.blocked) return;
    priceChange.value = null;
    await execute(estimate.value as E, false);
  }

  /** Closes the bar. A running request cannot be taken back. */
  function cancel() {
    if (phase.value === "running") return false;
    reset();
    phase.value = "closed";
    return true;
  }

  if (options.input) {
    watch(
      () => JSON.stringify(options.input!()),
      () => {
        if (phase.value !== "closed") cancel();
      },
    );
  }

  return reactive({
    phase,
    estimate,
    priceChange,
    error,
    /** Set while the project cannot start paid actions: disable the trigger. */
    blocked: standing,
    limit,
    warning,
    open,
    confirm,
    cancel,
  });
}

/** What `AppPaidActionConfirm` reads; any `usePaidAction` result fits. */
export type PaidAction = {
  readonly phase: PaidPhase;
  readonly estimate: PaidEstimate | null;
  readonly priceChange: { previousUsd: number | null } | null;
  readonly error: string | null;
  readonly blocked: LimitNotice | null;
  readonly limit: LimitNotice | null;
  readonly warning: SpendWarning | null;
  open: () => unknown;
  confirm: () => unknown;
  cancel: () => unknown;
};
