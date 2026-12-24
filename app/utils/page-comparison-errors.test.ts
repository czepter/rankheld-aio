import { describe, expect, it } from "vitest";

import { germanT } from "../test/locale-t";
import { classifyStartError, startErrorText } from "./page-comparison-errors";

const refusal = (statusCode: number, data: Record<string, unknown>) =>
  Object.assign(new Error("refused"), { statusCode, data: { data } });

describe("classifyStartError", () => {
  it("reads a running analysis with its id, or none", () => {
    expect(
      classifyStartError(
        refusal(409, { code: "comparison_running", comparisonId: "c1" }),
      ),
    ).toEqual({ kind: "running", comparisonId: "c1" });
    expect(
      classifyStartError(
        refusal(409, { code: "comparison_running", comparisonId: null }),
      ),
    ).toEqual({ kind: "running", comparisonId: null });
  });

  it("reads the daily limit and the queue states", () => {
    expect(
      classifyStartError(refusal(429, { code: "daily_cap_reached" })),
    ).toEqual({ kind: "dailyCap" });
    expect(
      classifyStartError(
        refusal(503, { code: "queue_busy", retryAfterSeconds: 300 }),
      ),
    ).toEqual({ kind: "queueBusy", retryAfterSeconds: 300 });
    expect(
      classifyStartError(refusal(503, { code: "queue_unavailable" })),
    ).toEqual({ kind: "queueUnavailable" });
  });

  it("reads the 400 codes with the field they name", () => {
    expect(
      classifyStartError(
        refusal(400, { code: "invalid_url", field: "rivalUrls.1" }),
      ),
    ).toEqual({ kind: "invalidUrl", field: "rivalUrls.1" });
    expect(
      classifyStartError(
        refusal(400, { code: "own_url_foreign_domain", field: "ownUrl" }),
      ),
    ).toEqual({ kind: "foreignDomain", field: "ownUrl" });
    expect(classifyStartError(refusal(400, { code: "duplicate_url" }))).toEqual(
      {
        kind: "duplicate",
      },
    );
    expect(
      classifyStartError(
        refusal(400, { code: "url_not_allowed", field: "ownUrl" }),
      ),
    ).toEqual({ kind: "urlNotAllowed", field: "ownUrl" });
    expect(classifyStartError(refusal(400, { code: "rivals_count" }))).toEqual({
      kind: "rivalsCount",
    });
  });

  it("calls everything else unknown", () => {
    expect(classifyStartError(refusal(500, {}))).toEqual({ kind: "unknown" });
    expect(classifyStartError(new Error("x"))).toEqual({ kind: "unknown" });
    expect(classifyStartError(null)).toEqual({ kind: "unknown" });
  });
});

describe("startErrorText", () => {
  const text = (error: Parameters<typeof startErrorText>[0]) => {
    const found = startErrorText(error);
    return found && germanT(found.key, found.params);
  };

  it("has no message for a running analysis", () => {
    expect(startErrorText({ kind: "running", comparisonId: "c" })).toBeNull();
  });

  it("words the refusals", () => {
    expect(text({ kind: "dailyCap" })).toBe(
      "Das Tageslimit für Vergleiche ist erreicht.",
    );
    expect(text({ kind: "queueBusy", retryAfterSeconds: 300 })).toContain(
      "in 5 Minuten",
    );
    expect(text({ kind: "queueBusy", retryAfterSeconds: null })).toContain(
      "in 5 Minuten",
    );
    expect(text({ kind: "duplicate" })).toBe("Diese Seite ist schon gewählt.");
    expect(text({ kind: "unknown" })).toBe(
      "Der Vergleich konnte nicht gestartet werden.",
    );
  });
});
