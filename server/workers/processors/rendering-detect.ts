import { asSystem } from "#server/services/context";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import {
  persistDetectedRenderingMode,
  sampleProjectUrls as sampleProjectUrlsService,
} from "#server/services/rendering/detect";
// import { Redis } from "ioredis";
import { missingRow, toJobError } from "../lib/job-failures";
import { componentLogger } from "#server/infra/logger";
import { jobLogger } from "../lib/job-logger";

import { safeFetch } from "#server/infra/outbound/safe-fetch";
import {
  publishProjectEvent,
  createRenderingDetectProgressEvent,
  createRenderingDetectCompleteEvent,
} from "#server/services/events/project-events";
import { isBrowserlessConfigured, renderContent } from "../lib/browserless";
/** Module-level for the analysis helpers; rebound per job in the processor. */
const log = componentLogger("renderingDetect");

export interface RenderingSignals {
  staticDomSize: number;
  dynamicDomSize: number;
  domChangePercentage: number;
  scriptExecutionTime: number;
  contentChanged: boolean;
  hasHydration: boolean;
}

interface RenderingDetectionResult {
  projectId: number;
  detectedMode: "static" | "dynamic" | "auto";
  confidence: number;
  signals: RenderingSignals[];
  sampledUrls: string[];
  detectionTimestamp: Date;
  success: boolean;
  status?: "skipped";
  reason?: "browserless-not-configured";
}

/**
 * Extract text content from HTML (simple DOM text extraction)
 */
function extractTextContent(html: string): string {
  // Remove script and style elements
  let text = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "");

  // Remove HTML tags
  text = text.replace(/<[^>]+>/g, "");

  // Normalize whitespace
  text = text.replace(/\s+/g, " ").trim();

  return text;
}

/**
 * Analyze rendering signals for a single URL
 */
async function analyzeUrl(url: string): Promise<RenderingSignals | null> {
  try {
    // Fetch initial HTML (static content)
    const staticResult = await safeFetch(url);
    const status = staticResult.finalStatus ?? 0;
    if (staticResult.error || status < 200 || status > 299) {
      log.warn(
        { url, status, code: staticResult.error?.code },
        "sampled URL could not be read",
      );
      return null;
    }
    if (staticResult.body === null) return null;
    const staticContent = staticResult.body.toString("utf8");
    const staticDomSize = staticContent.length;

    // Fetch with Browserless (rendered content)
    const renderStartedAt = performance.now();
    const { html: dynamicContent } = await renderContent(url, {
      timeoutMs: 15000,
    });
    const renderTimeMs = performance.now() - renderStartedAt;
    const dynamicDomSize = dynamicContent.length;

    // Extract and compare text content
    const staticText = extractTextContent(staticContent);
    const dynamicText = extractTextContent(dynamicContent);

    // Calculate content change percentage
    // const staticWords = staticText.split(/\s+/).length;
    // const dynamicWords = dynamicText.split(/\s+/).length;
    const contentChanged = staticText !== dynamicText;
    const domChangePercentage =
      staticDomSize > 0
        ? (Math.abs(dynamicDomSize - staticDomSize) / staticDomSize) * 100
        : 0;

    // Detect signs of hydration
    const hasHydration =
      staticContent.toLowerCase().includes("hydrate") ||
      dynamicContent.toLowerCase().includes("__nuxt") ||
      dynamicContent.toLowerCase().includes("__next") ||
      dynamicContent.toLowerCase().includes("react-root");

    const scriptExecutionTime = renderTimeMs;

    return {
      staticDomSize,
      dynamicDomSize,
      domChangePercentage,
      scriptExecutionTime,
      contentChanged,
      hasHydration,
    };
  } catch (error) {
    // Do not log the URL to avoid token leakage
    log.warn({ err: error }, "rendering analysis failed for a URL");
    return null;
  }
}

/**
 * Sample 3-5 representative URLs from a project
 */
async function sampleProjectUrls(
  projectId: number,
  sampleSize: number = 4,
): Promise<string[]> {
  // Random sample of this project's distinct page URLs. See
  // server/repositories/page.repo.ts's `randomDistinctUrlSample` for why the
  // DISTINCT has to be resolved in a subquery before `ORDER BY random()` is
  // applied over it (a naive `.selectDistinct(...).orderBy(() =>
  // Math.random())` throws Postgres 42P10 on every call).
  return sampleProjectUrlsService(projectId, sampleSize);
}

/**
 * Detect rendering mode based on collected signals.
 *
 * Exported for testing: this is the scoring the whole processor exists to
 * produce, and it is pure — signals in, mode + confidence out. The
 * characterization suite mocks `fetch`, so it exercises sampling and
 * persistence but never these thresholds; a stubbed-out
 * `it.skip("should calculate rendering confidence score")` stood in for them
 * and asserted `expect(true).toBe(true)`.
 */
export function detectRenderingMode(signals: RenderingSignals[]): {
  mode: "static" | "dynamic" | "auto";
  confidence: number;
} {
  if (signals.length === 0) {
    return { mode: "auto", confidence: 0 };
  }

  let dynamicScore = 0;
  let staticScore = 0;

  for (const signal of signals) {
    // Content change > 5% suggests dynamic rendering
    if (signal.domChangePercentage > 5) {
      dynamicScore += signal.domChangePercentage / 10;
    }

    // Hydration indicators suggest dynamic rendering
    if (signal.hasHydration) {
      dynamicScore += 20;
    }

    // Significant text content change suggests dynamic rendering
    if (signal.contentChanged) {
      dynamicScore += 15;
    }

    // Script execution time > 2s suggests dynamic rendering
    if (signal.scriptExecutionTime > 2000) {
      dynamicScore += 10;
    }

    // Minimal DOM change and no hydration suggests static rendering
    if (signal.domChangePercentage < 2 && !signal.hasHydration) {
      staticScore += 20;
    }
  }

  const totalScore = dynamicScore + staticScore;
  const confidence =
    totalScore > 0 ? Math.max(dynamicScore, staticScore) / totalScore : 0;

  if (dynamicScore > staticScore * 1.5) {
    return { mode: "dynamic", confidence: Math.min(confidence, 1) };
  } else if (staticScore > dynamicScore * 1.5) {
    return { mode: "static", confidence: Math.min(confidence, 1) };
  }

  return { mode: "auto", confidence: 0.5 };
}

/**
 * Main rendering detection processor
 */
export async function processRenderingDetection(job: {
  data: { projectId: number };
}): Promise<RenderingDetectionResult> {
  const { projectId } = job.data;

  const log = jobLogger(job).child({ projectId });

  try {
    // Load project
    // Workers act with no user, so the ownership check is bypassed
    // explicitly and greppably via asSystem — `rg "asSystem\("` is meant to
    // be a complete inventory of every bypass, and a one-line pass-through
    // wrapper in the service put this one a hop away from that grep.
    const project = await findProjectByIdAsSystem(
      asSystem("rendering-detect"),
      projectId,
    );

    if (!project) {
      // Dead-letter: a deleted project never comes back.
      throw missingRow(`Project ${projectId} not found`);
    }

    // Without a browser there is nothing to compare the static HTML against,
    // so the stored mode stays as it is.
    if (!isBrowserlessConfigured()) {
      log.info("Browserless is not configured; skipping rendering detection");
      return {
        status: "skipped",
        reason: "browserless-not-configured",
        projectId,
        detectedMode: "auto",
        confidence: 0,
        signals: [],
        sampledUrls: [],
        detectionTimestamp: new Date(),
        success: true,
      };
    }

    // Sample representative URLs
    const sampledUrls = await sampleProjectUrls(projectId, 4);

    if (sampledUrls.length === 0) {
      log.info("no sampled URLs; skipping rendering detection");
      return {
        projectId,
        detectedMode: "auto",
        confidence: 0,
        signals: [],
        sampledUrls: [],
        detectionTimestamp: new Date(),
        success: true,
      };
    }

    log.debug({ sampledUrls: sampledUrls.length }, "analyzing sampled URLs");

    // Analyze each URL
    const signals: RenderingSignals[] = [];

    for (const [i, url] of sampledUrls.entries()) {
      log.debug(
        { url, index: i + 1, total: sampledUrls.length },
        "analyzing URL",
      );

      // Emit progress event for each URL
      await publishProjectEvent(
        projectId,
        createRenderingDetectProgressEvent(url, i + 1, sampledUrls.length),
      );

      const signal = await analyzeUrl(url);
      if (signal) signals.push(signal);
    }

    if (signals.length === 0) {
      throw new Error(
        `Rendering detection failed: none of the ${sampledUrls.length} sampled URLs produced a usable signal`,
      );
    }

    // Detect rendering mode based on signals
    const { mode, confidence } = detectRenderingMode(signals);

    // Update project with detected rendering mode
    const detectionTimestamp = new Date();

    await persistDetectedRenderingMode(projectId, mode, detectionTimestamp);

    log.info(
      { mode, confidence, urlsAnalyzed: signals.length },
      "detected rendering mode",
    );

    // Emit completion event with summary
    await publishProjectEvent(
      projectId,
      createRenderingDetectCompleteEvent(mode, signals.length),
    );

    return {
      projectId,
      detectedMode: mode,
      confidence,
      signals,
      sampledUrls,
      detectionTimestamp,
      success: true,
    };
  } catch (error: unknown) {
    log.error({ err: error }, "rendering detection failed");
    throw toJobError(error);
  }
}
