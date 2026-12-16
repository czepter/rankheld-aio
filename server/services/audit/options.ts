import { z } from "zod";

import { ServiceError } from "#server/services/errors";

import {
  DEFAULT_MAX_PAGES,
  MAX_EXCLUDE_PATTERN_LENGTH,
  MAX_EXCLUDE_PATTERNS,
  MAX_MAX_PAGES,
  MIN_MAX_PAGES,
} from "./limits";
import { isExcluded, normalizeAuditUrl } from "./urls";

import type { AuditOptions } from "~~/shared/types/audit";

export const auditOptionsSchema = z
  .object({
    startUrl: z.string().trim().min(1).max(2_000).optional(),
    maxPages: z.number().int().min(MIN_MAX_PAGES).max(MAX_MAX_PAGES).optional(),
    lighthouse: z.enum(["off", "auto"]).optional(),
    renderJavascript: z.boolean().optional(),
    excludePaths: z
      .array(z.string().trim().min(1).max(MAX_EXCLUDE_PATTERN_LENGTH))
      .max(MAX_EXCLUDE_PATTERNS)
      .optional(),
  })
  .strict();

export type AuditOptionsInput = z.infer<typeof auditOptionsSchema>;

/** Fills in the defaults and refuses what cannot run. */
export function resolveAuditOptions(
  input: AuditOptionsInput,
  rootUrl: string,
  renderAvailable: boolean,
): AuditOptions {
  const parsed = auditOptionsSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(422, "AUDIT_INVALID_OPTIONS", {
      fields: parsed.error.issues.map((issue) => issue.path.join(".")),
    });
  }
  const options = parsed.data;

  const wanted = options.startUrl ?? rootUrl.trim();
  const startUrl = normalizeAuditUrl(
    wanted.includes("://") ? wanted : `https://${wanted}`,
  );
  if (!startUrl) throw new ServiceError(422, "AUDIT_INVALID_START_URL");

  const excludePaths = options.excludePaths ?? [];
  if (isExcluded(startUrl, excludePaths)) {
    throw new ServiceError(422, "AUDIT_START_URL_EXCLUDED");
  }

  const renderJavascript = options.renderJavascript ?? false;
  if (renderJavascript && !renderAvailable) {
    throw new ServiceError(422, "AUDIT_RENDER_UNAVAILABLE");
  }

  return {
    startUrl,
    maxPages: options.maxPages ?? DEFAULT_MAX_PAGES,
    // Without the render service every measurement would fail.
    lighthouse: options.lighthouse ?? (renderAvailable ? "auto" : "off"),
    renderJavascript,
    excludePaths,
  };
}
