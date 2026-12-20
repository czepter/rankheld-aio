import type { ProjectRow } from "#server/repositories/project.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type {
  BacklinkProviderScope,
  BacklinkRequestTarget,
} from "#server/services/provider/calls/backlinks-request";
import type { ProviderCallContext } from "#server/services/provider/types";
import type { BacklinkTargetInput } from "~~/shared/types/backlinks";
import {
  scopeHasHistory,
  scopeIsSupported,
} from "~~/shared/utils/backlink-figures";
import type { ProviderFeatureKey } from "~~/shared/utils/provider-features";
import {
  RESEARCH_TARGET_MAX_LENGTH,
  RESEARCH_TARGET_MESSAGES,
  parseResearchTarget,
  type ResearchTarget,
} from "~~/shared/utils/research-target";
import { decodedText, hasUnsafeText } from "~~/shared/utils/text-safety";

import { amountsVisibleTo } from "#server/services/spend/amounts-visible";

import { assertBacklinksEnabled } from "./gate";

/**
 * Everything a backlink request checks before it may spend money (RANKH-54):
 * the owner (404), the switch (503), the target (400) and the scope (400).
 * No provider call is made for a request this refuses.
 */

export function badRequest(
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): ServiceError {
  return new ServiceError(400, message, { code, ...extra });
}

/** Direction marks and overrides: invisible, and they reorder what is shown. */
const DIRECTION = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/**
 * Free text that goes to the provider or into a stored label: no control
 * characters, direction overrides or lone surrogates. A 400 before any call;
 * such text would otherwise be sent (and billed) or stored as it is.
 */
export function assertCleanText(value: string, name: string): void {
  const unsafe = (text: string) => hasUnsafeText(text) || DIRECTION.test(text);
  // Address searches resolve percent escapes before they are sent.
  if (unsafe(value) || unsafe(decodedText(value))) {
    throw badRequest(
      "invalid_text",
      `The ${name} contains characters that are not allowed`,
      { field: name },
    );
  }
}

export type BacklinkResolved = {
  actor: Actor;
  project: ProjectRow;
  ctx: ProviderCallContext;
  target: ResearchTarget;
  requestTarget: BacklinkRequestTarget;
  /** The switch on "all links". */
  includeSpam: boolean;
  /** Whether the caller may see amounts. */
  showAmounts: boolean;
};

export type BacklinkRequestInput = BacklinkTargetInput & {
  includeSpam?: boolean;
};

export async function resolveBacklinkRequest(
  actor: Actor,
  projectCuid: string,
  input: BacklinkRequestInput,
  options: { history?: boolean; feature?: ProviderFeatureKey } = {},
): Promise<BacklinkResolved> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  await assertBacklinksEnabled();

  const raw = input.target ?? "";
  if (typeof raw !== "string" || raw.length > RESEARCH_TARGET_MAX_LENGTH + 1) {
    throw new ServiceError(400, RESEARCH_TARGET_MESSAGES.too_long, {
      code: "invalid_target",
      reason: "too_long",
    });
  }
  assertCleanText(raw, "target");
  let parsed = parseResearchTarget(raw, input.scope);
  // The provider has no folder target: an address with a path and no chosen
  // scope is a page here (the domain research keeps its folder default).
  if (
    input.scope === undefined &&
    parsed.ok &&
    parsed.target.scope === "folder"
  ) {
    parsed = parseResearchTarget(raw, "url");
  }
  if (!parsed.ok) {
    throw new ServiceError(400, RESEARCH_TARGET_MESSAGES[parsed.reason], {
      code: "invalid_target",
      reason: parsed.reason,
    });
  }
  const { target } = parsed;
  if (!scopeIsSupported(target.scope)) {
    throw badRequest(
      "scope_not_supported",
      "The provider does not offer backlink data for this scope",
      { scope: target.scope },
    );
  }
  if (options.history && !scopeHasHistory(target.scope)) {
    throw badRequest(
      "scope_not_supported",
      "The growth history exists only for a domain, not for a folder or a single address",
      { scope: target.scope },
    );
  }
  return {
    actor,
    project,
    ctx: {
      actor,
      projectCuid: project.cuid,
      feature: options.feature ?? "backlinks",
    },
    target,
    requestTarget: {
      host: target.host,
      path: target.path,
      scope: target.scope as BacklinkProviderScope,
      ...(target.address !== undefined ? { address: target.address } : {}),
    },
    includeSpam: input.includeSpam === true,
    showAmounts: await amountsVisibleTo(actor),
  };
}

/** An amount for the caller: the charged amount, or null where owners may not see it. */
export function shownUsd(
  r: Pick<BacklinkResolved, "showAmounts">,
  usd: number,
): number | null {
  return r.showAmounts ? usd : null;
}
