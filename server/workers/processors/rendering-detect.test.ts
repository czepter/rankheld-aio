import { readFileSync } from "node:fs";

import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  detectRenderingMode,
  processRenderingDetection,
  type RenderingSignals,
} from "./rendering-detect";

const mocks = vi.hoisted(() => {
  const noopLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  noopLogger.child.mockReturnValue(noopLogger);

  return {
    noopLogger,
    findProjectByIdAsSystem: vi.fn(),
    sampleProjectUrls: vi.fn(),
    persistDetectedRenderingMode: vi.fn(async () => {}),
    safeFetch: vi.fn(),
    isBrowserlessConfigured: vi.fn(() => true),
    renderContent: vi.fn(),
    publishProjectEvent: vi.fn(async () => {}),
  };
});

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => mocks.noopLogger,
}));
vi.mock("../lib/job-logger", () => ({
  jobLogger: () => mocks.noopLogger,
}));
vi.mock("#server/services/projects/access", () => ({
  findProjectByIdAsSystem: mocks.findProjectByIdAsSystem,
}));
vi.mock("#server/services/rendering/detect", () => ({
  sampleProjectUrls: mocks.sampleProjectUrls,
  persistDetectedRenderingMode: mocks.persistDetectedRenderingMode,
}));
vi.mock("#server/infra/outbound/safe-fetch", () => ({
  safeFetch: mocks.safeFetch,
}));
vi.mock("../lib/browserless", () => ({
  isBrowserlessConfigured: mocks.isBrowserlessConfigured,
  renderContent: mocks.renderContent,
}));
vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createRenderingDetectProgressEvent: (
    url: string,
    index: number,
    total: number,
  ) => ({
    type: "rendering-detect-progress",
    timestamp: "2026-06-01T00:00:00.000Z",
    metadata: { url, index, total },
  }),
  createRenderingDetectCompleteEvent: (
    detectedMode: "static" | "dynamic" | "auto",
    samplesAnalyzed: number,
  ) => ({
    type: "rendering-detect-complete",
    timestamp: "2026-06-01T00:00:00.000Z",
    metadata: {
      detected_mode: detectedMode,
      samples_analyzed: samplesAnalyzed,
    },
  }),
}));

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
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isBrowserlessConfigured.mockReturnValue(true);
    mocks.sampleProjectUrls.mockResolvedValue([
      "https://example.com/",
      "https://example.com/about",
    ]);
  });

  it("does not classify analysis failures as static rendering signals", () => {
    const source = readFileSync(
      new URL("./rendering-detect.ts", import.meta.url),
      "utf8",
    );

    expect(source).toContain("Promise<RenderingSignals | null>");
    expect(source).toContain("if (signal) signals.push(signal);");
  });

  describe("when all probes fail (RANKH-182)", () => {
    const priorStates = [
      {
        label: "a project previously detected as static",
        project: {
          id: 11,
          renderingMode: "static",
          renderingDetectedAt: new Date("2026-05-01T10:00:00.000Z"),
        },
      },
      {
        label: "a project previously detected as dynamic",
        project: {
          id: 12,
          renderingMode: "dynamic",
          renderingDetectedAt: new Date("2026-05-02T10:00:00.000Z"),
        },
      },
      {
        label: "a new project with no prior detection (auto / null)",
        project: {
          id: 13,
          renderingMode: "auto",
          renderingDetectedAt: null,
        },
      },
      {
        label: "a new project with null renderingMode and null timestamp",
        project: {
          id: 14,
          renderingMode: null,
          renderingDetectedAt: null,
        },
      },
    ];

    it.each(priorStates)(
      "fails the job without persisting or emitting completion for $label when all probes return non-2xx",
      async ({ project }) => {
        mocks.findProjectByIdAsSystem.mockResolvedValue(project);
        mocks.safeFetch.mockResolvedValue({
          finalStatus: 503,
          body: null,
          error: null,
        });

        const error = await processRenderingDetection({
          data: { projectId: project.id },
        }).catch((thrown: unknown) => thrown);

        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(UnrecoverableError);
        expect((error as Error).message).toMatch(
          /usable signal|probes failed/i,
        );
        expect(mocks.safeFetch).toHaveBeenCalledTimes(2);
        expect(mocks.persistDetectedRenderingMode).not.toHaveBeenCalled();
        expect(mocks.publishProjectEvent).not.toHaveBeenCalledWith(
          project.id,
          expect.objectContaining({ type: "rendering-detect-complete" }),
        );
      },
    );

    it.each(priorStates)(
      "fails the job without persisting or emitting completion for $label when the render service is down",
      async ({ project }) => {
        mocks.findProjectByIdAsSystem.mockResolvedValue(project);
        mocks.safeFetch.mockResolvedValue({
          finalStatus: 200,
          body: Buffer.from("<html><body>Hello</body></html>"),
          error: null,
        });
        mocks.renderContent.mockRejectedValue(
          new Error("Browserless connection refused"),
        );

        const error = await processRenderingDetection({
          data: { projectId: project.id },
        }).catch((thrown: unknown) => thrown);

        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(UnrecoverableError);
        expect((error as Error).message).toMatch(
          /usable signal|probes failed/i,
        );
        expect(mocks.safeFetch).toHaveBeenCalledTimes(2);
        expect(mocks.renderContent).toHaveBeenCalledTimes(2);
        expect(mocks.persistDetectedRenderingMode).not.toHaveBeenCalled();
        expect(mocks.publishProjectEvent).not.toHaveBeenCalledWith(
          project.id,
          expect.objectContaining({ type: "rendering-detect-complete" }),
        );
      },
    );
  });

  it("updates rendering mode normally when at least one probe yields a signal", async () => {
    mocks.findProjectByIdAsSystem.mockResolvedValue({
      id: 21,
      renderingMode: "auto",
      renderingDetectedAt: null,
    });
    const html = "<html><body><h1>Static page</h1></body></html>";
    mocks.safeFetch
      .mockResolvedValueOnce({
        finalStatus: 502,
        body: null,
        error: null,
      })
      .mockResolvedValueOnce({
        finalStatus: 200,
        body: Buffer.from(html),
        error: null,
      });
    mocks.renderContent.mockResolvedValueOnce({ html });

    const result = await processRenderingDetection({
      data: { projectId: 21 },
    });

    expect(result.success).toBe(true);
    expect(result.detectedMode).toBe("static");
    expect(result.signals).toHaveLength(1);
    expect(mocks.persistDetectedRenderingMode).toHaveBeenCalledTimes(1);
    expect(mocks.persistDetectedRenderingMode).toHaveBeenCalledWith(
      21,
      "static",
      result.detectionTimestamp,
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      21,
      expect.objectContaining({
        type: "rendering-detect-complete",
        metadata: {
          detected_mode: "static",
          samples_analyzed: 1,
        },
      }),
    );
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
