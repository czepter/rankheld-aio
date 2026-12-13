import { describe, expect, it } from "vitest";

import { DataForSeoTransportError } from "#server/infra/provider/dataforseo-http";

import {
  CostAboveMaxError,
  ProviderError,
  classifyDataForSeoStatus,
  classifyHttpStatus,
  isTransientDataForSeoStatus,
} from "../errors";
import { toProviderError } from "../transport-errors";

describe("classifyDataForSeoStatus", () => {
  it("maps balance, rate limit and everything else", () => {
    expect(classifyDataForSeoStatus(40200)).toBe("provider_out_of_balance");
    expect(classifyDataForSeoStatus(40210)).toBe("provider_out_of_balance");
    expect(classifyDataForSeoStatus(40202)).toBe("provider_rate_limited");
    expect(classifyDataForSeoStatus(40209)).toBe("provider_rate_limited");
    expect(classifyDataForSeoStatus(40100)).toBe("provider_failed");
    expect(classifyDataForSeoStatus(50000)).toBe("provider_failed");
    expect(classifyDataForSeoStatus(null)).toBe("provider_failed");
  });
});

describe("isTransientDataForSeoStatus", () => {
  it("retries rate limits and 5xxxx server errors, except 50100", () => {
    expect(isTransientDataForSeoStatus(40202)).toBe(true);
    expect(isTransientDataForSeoStatus(40209)).toBe(true);
    expect(isTransientDataForSeoStatus(50000)).toBe(true);
    expect(isTransientDataForSeoStatus(50100)).toBe(false);
    expect(isTransientDataForSeoStatus(40200)).toBe(false);
    expect(isTransientDataForSeoStatus(40501)).toBe(false);
    expect(isTransientDataForSeoStatus(null)).toBe(false);
  });
});

describe("classifyHttpStatus", () => {
  it("maps 402 and 429, otherwise failed", () => {
    expect(classifyHttpStatus(402)).toBe("provider_out_of_balance");
    expect(classifyHttpStatus(429)).toBe("provider_rate_limited");
    expect(classifyHttpStatus(500)).toBe("provider_failed");
  });
});

describe("ProviderError", () => {
  it("carries the public status of its code", () => {
    const status = (code: ConstructorParameters<typeof ProviderError>[0]) =>
      new ProviderError(code, "m").statusCode;
    expect(status("provider_not_configured")).toBe(503);
    expect(status("provider_out_of_balance")).toBe(503);
    expect(status("provider_rate_limited")).toBe(429);
    expect(status("provider_timeout")).toBe(504);
    expect(status("provider_failed")).toBe(502);
  });
});

describe("CostAboveMaxError", () => {
  it("is a 422 that names both amounts", () => {
    const error = new CostAboveMaxError(0.5, 0.1);
    expect(error.statusCode).toBe(422);
    expect(error.data).toMatchObject({
      code: "cost_above_max",
      maxUsd: 0.5,
      maxCostUsd: 0.1,
    });
  });
});

describe("toProviderError", () => {
  it("translates each transport failure", () => {
    const code = (
      kind: ConstructorParameters<typeof DataForSeoTransportError>[0],
      status: number | null = null,
    ) =>
      toProviderError(
        new DataForSeoTransportError(kind, "m", status),
      ) as ProviderError;
    expect(code("not_configured").code).toBe("provider_not_configured");
    expect(code("timeout")).toMatchObject({
      code: "provider_timeout",
      possiblyBilled: true,
    });
    expect(code("connection")).toMatchObject({
      code: "provider_failed",
      possiblyBilled: false,
    });
    expect(code("connection_lost")).toMatchObject({
      code: "provider_failed",
      possiblyBilled: true,
    });
    expect(code("http", 402).code).toBe("provider_out_of_balance");
    expect(code("http", 429).code).toBe("provider_rate_limited");
    expect(code("http", 500).code).toBe("provider_failed");
  });

  it("counts a gateway error after sending as possibly billed, and nothing else", () => {
    const billed = (status: number) =>
      (
        toProviderError(
          new DataForSeoTransportError("http", "m", status),
        ) as ProviderError
      ).possiblyBilled;
    expect([408, 502, 504].map(billed)).toEqual([true, true, true]);
    expect([400, 401, 402, 429, 500, 503].map(billed)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("returns anything else unchanged", () => {
    const other = new Error("boom");
    expect(toProviderError(other)).toBe(other);
  });
});
