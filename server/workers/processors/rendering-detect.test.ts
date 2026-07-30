import { readFileSync } from "node:fs";

import { describe, it, expect } from "vitest";

import { detectRenderingMode, type RenderingSignals } from "./rendering-detect";

function signal(overrides: Partial<RenderingSignals> = {}): RenderingSignals {
  return {
    staticDomSize: 1000,
    dynamicDomSize: 1000,
    domChangePercentage: 0,
    scriptExecutionTime: 0,
    contentChanged: false,
    hasHydration: false,
    ...overrides,
  };
}

describe("processRenderingDetection", () => {
  it("does not classify analysis failures as static rendering signals", () => {
    const source = readFileSync(
      new URL("./rendering-detect.ts", import.meta.url),
      "utf8",
    );

    expect(source).toContain("Promise<RenderingSignals | null>");
    expect(source).toContain("if (signal) signals.push(signal);");
  });
});

/**
 * Replaces two `it.skip` stubs whose bodies were `expect(true).toBe(true)` —
 * "should detect static vs dynamic rendering mode" and "should calculate
 * rendering confidence score". They read as covered in any coverage tool and
 * asserted nothing, and the characterization suite could not stand in for
 * them: it mocks `fetch`, so it exercises sampling and persistence but never
 * reaches this scoring at all.
 *
 * This is the decision the whole processor exists to produce — it sets a
 * project's `renderingMode`, which decides whether every later page-status
 * check pays for a Browserless render.
 */
describe("detectRenderingMode", () => {
  it("returns auto with zero confidence when nothing was measured", () => {
    // Not "static". No signal is not evidence of a static site, and defaulting
    // the other way would silently switch off rendering for a project whose
    // pages simply all failed to fetch.
    expect(detectRenderingMode([])).toEqual({ mode: "auto", confidence: 0 });
  });

  it("calls a page static when the DOM barely moves and nothing hydrates", () => {
    const result = detectRenderingMode([
      signal({ domChangePercentage: 0.5 }),
      signal({ domChangePercentage: 1.2 }),
    ]);
    expect(result.mode).toBe("static");
    expect(result.confidence).toBe(1);
  });

  it("calls a page dynamic on hydration markers alone", () => {
    const result = detectRenderingMode([signal({ hasHydration: true })]);
    expect(result.mode).toBe("dynamic");
    expect(result.confidence).toBeGreaterThan(0);
  });

  it("calls a page dynamic when the rendered DOM diverges from the static one", () => {
    const result = detectRenderingMode([
      signal({ domChangePercentage: 60, contentChanged: true }),
    ]);
    expect(result.mode).toBe("dynamic");
  });

  it("stays on auto when the evidence is mixed rather than guessing", () => {
    // 2% change is above the static threshold (<2) and below the dynamic one
    // (>5), so neither score moves. A processor that guessed here would flip
    // a project's rendering mode on noise.
    const result = detectRenderingMode([signal({ domChangePercentage: 2 })]);
    expect(result).toEqual({ mode: "auto", confidence: 0.5 });
  });

  it("needs a clear majority, not a bare one, before leaving auto", () => {
    // One clearly static page (staticScore 20) against one hydrating page
    // (dynamicScore 20). Dead level, so neither side clears the 1.5x lead the
    // classifier requires and it declines to commit — which is the right
    // answer for a site that is half and half.
    const result = detectRenderingMode([
      signal({ domChangePercentage: 0 }),
      signal({ hasHydration: true }),
    ]);
    expect(result).toEqual({ mode: "auto", confidence: 0.5 });
  });

  it("never reports a confidence above 1", () => {
    const result = detectRenderingMode([
      signal({
        domChangePercentage: 400,
        contentChanged: true,
        hasHydration: true,
        scriptExecutionTime: 9000,
      }),
    ]);
    expect(result.confidence).toBeLessThanOrEqual(1);
  });
});
