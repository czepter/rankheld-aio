import { describe, expect, it, vi } from "vitest";

import {
  CostAboveMaxError,
  PROVIDER_ERROR_CODES,
  ProviderError,
} from "#server/services/provider/errors";

import {
  SPEND_SCOPES,
  SpendLimitReachedError,
} from "#server/services/spend/errors";

import { toSafeMcpServiceError } from "../error-boundary";

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

describe("MCP boundary: provider errors", () => {
  it("gives every provider code a fixed message that hides the provider's own text", () => {
    for (const code of PROVIDER_ERROR_CODES) {
      const safe = toSafeMcpServiceError(
        new ProviderError(code, "internal: login=secret", 40501),
      );
      expect(safe).not.toBeNull();
      expect(safe!.message).not.toContain("secret");
      expect(safe!.message.length).toBeGreaterThan(20);
    }
  });

  it("keeps the public status of the code", () => {
    expect(
      toSafeMcpServiceError(new ProviderError("provider_rate_limited", "x"))
        ?.statusCode,
    ).toBe(429);
  });

  it("tells an agent how to react to cost_above_max", () => {
    const safe = toSafeMcpServiceError(new CostAboveMaxError(0.5, 0.1));
    expect(safe?.statusCode).toBe(422);
    expect(safe?.message).toContain("maxCostUsd");
  });
});

describe("MCP boundary: spend limits", () => {
  it("answers every scope with a fixed message, 402, and no amounts", () => {
    for (const scope of SPEND_SCOPES) {
      const safe = toSafeMcpServiceError(
        new SpendLimitReachedError(scope, 123.45, 120.01, 4.5, "adhoc"),
      );
      expect(safe?.statusCode).toBe(402);
      expect(safe?.message).not.toMatch(/123|120|4\.5/);
      expect(safe?.message.length).toBeGreaterThan(20);
    }
  });

  it("tells the scopes apart", () => {
    const message = (scope: (typeof SPEND_SCOPES)[number]) =>
      toSafeMcpServiceError(new SpendLimitReachedError(scope, 1, 1, 1, "adhoc"))
        ?.message;
    expect(new Set(SPEND_SCOPES.map(message)).size).toBe(SPEND_SCOPES.length);
  });
});
