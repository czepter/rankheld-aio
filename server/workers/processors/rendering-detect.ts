import { asSystem } from "#server/services/context";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";
import {
  persistDetectedRenderingMode,
  sampleProjectUrls as sampleProjectUrlsService,
} from "#server/services/rendering/detect";
// import { Redis } from "ioredis";
import { missingRow, toJobError } from "../lib/job-failures";
import {
  validateUrl,
  UrlValidationError,
  fetchWithRedirectValidation,
} from "../lib/url-validator";
import {
  publishProjectEvent,
  createRenderingDetectProgressEvent,
  createRenderingDetectCompleteEvent,
} from "#server/services/events/project-events";
import {
  createBrowserlessContentPayload,
  createBrowserlessRequest,
  isBrowserlessConfigured,
} from "../lib/browserless";

// const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");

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
}

/**
 * Fetch a URL with timeout and error handling
 */
async function fetchUrl(
  url: string,
  timeoutMs: number = 10000,
  useBrowserless: boolean = false,
): Promise<{
  content: string;
  statusCode: number;
  executionTime?: number;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const startTime = performance.now();

  try {
    // Validate URL to prevent SSRF (pins IP for TOCTOU protection)
    try {
      await validateUrl(url);
    } catch (error) {
      if (error instanceof UrlValidationError) {
        console.warn(
          `[renderingDetect] URL validation failed: ${error.message}`,
        );
      } else {
        console.warn(`[renderingDetect] URL validation failed`);
      }
      throw error;
    }

    let fetchUrl = url;
    const headers: HeadersInit = {
      "User-Agent": "RankHeld/1.0 (+https://rankheld.io)",
    };
    const requestInit: RequestInit = {
      signal: controller.signal,
      headers,
    };

    const shouldUseBrowserless = useBrowserless && isBrowserlessConfigured();

    if (shouldUseBrowserless) {
      // Use Browserless /content endpoint for rendered content
      const browserlessRequest = createBrowserlessRequest("/content");
      fetchUrl = browserlessRequest.url;
      Object.assign(headers, {
        "Content-Type": "application/json",
        ...browserlessRequest.headers,
      });
      requestInit.method = "POST";
      requestInit.body = JSON.stringify(
        createBrowserlessContentPayload({ url }),
      );
    }

    // Browserless requests go to our own configured Browserless endpoint
    // (not user-controlled), so a plain `fetch` is fine there. The direct
    // crawl fetches the project's own URL, so it goes through
    // `fetchWithRedirectValidation`: SSRF-checked and pinned-IP-verified at
    // every hop, so a validated public URL that redirects to a private/
    // metadata IP is rejected instead of silently followed.
    const response = shouldUseBrowserless
      ? await fetch(fetchUrl, requestInit)
      : await fetchWithRedirectValidation(fetchUrl, requestInit);

    const executionTime = performance.now() - startTime;

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    let content: string;

    if (shouldUseBrowserless) {
      // Browserless returns JSON with data.content
      const json = (await response.json()) as { data?: { html?: string } };
      content = json.data?.html || "";
    } else {
      content = await response.text();
    }

    return {
      content,
      statusCode: response.status,
      executionTime,
    };
  } finally {
    clearTimeout(timeout);
  }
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
    // Validate URL to prevent SSRF attacks (pins IP for TOCTOU protection)
    try {
      await validateUrl(url);
    } catch (validationError) {
      if (validationError instanceof UrlValidationError) {
        console.warn(
          `[renderingDetect] URL validation failed for ${url}: ${validationError.message} (code: ${validationError.code})`,
        );
      } else {
        console.warn(
          `[renderingDetect] URL validation failed for ${url}: ${validationError}`,
        );
      }
      return null;
    }

    // Fetch initial HTML (static content)
    const staticResult = await fetchUrl(url, 10000, false);
    const staticContent = staticResult.content;
    const staticDomSize = staticContent.length;

    // Fetch with Browserless (rendered content)
    const dynamicResult = await fetchUrl(url, 15000, true);
    const dynamicContent = dynamicResult.content;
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

    const scriptExecutionTime = dynamicResult.executionTime || 0;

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
    console.error(`[renderingDetect] Error analyzing URL:`, error);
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

  console.log(
    `[renderingDetect] Processing rendering detection for project ${projectId}`,
  );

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

    // Sample representative URLs
    const sampledUrls = await sampleProjectUrls(projectId, 4);

    if (sampledUrls.length === 0) {
      console.log(
        `[renderingDetect] No URLs found for project ${projectId}, skipping detection`,
      );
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

    console.log(
      `[renderingDetect] Analyzing ${sampledUrls.length} sampled URLs for project ${projectId}`,
    );

    // Validate URLs before analysis (pins IPs for TOCTOU protection)
    const validatedUrls: string[] = [];

    for (const url of sampledUrls) {
      try {
        await validateUrl(url);
        validatedUrls.push(url);
      } catch (validationError) {
        if (validationError instanceof UrlValidationError) {
          console.warn(
            `[renderingDetect] Pre-analysis validation failed for ${url}: ${validationError.message} (code: ${validationError.code})`,
          );
        } else {
          console.warn(
            `[renderingDetect] Pre-analysis validation failed for ${url}: ${validationError}`,
          );
        }
        // Skip invalid URLs
      }
    }

    // Analyze each validated URL
    const signals: RenderingSignals[] = [];

    for (let i = 0; i < validatedUrls.length; i++) {
      const url = validatedUrls[i];
      console.log(`[renderingDetect] Analyzing URL: ${url}`);

      // Emit progress event for each URL
      await publishProjectEvent(
        projectId,
        createRenderingDetectProgressEvent(url, i + 1, validatedUrls.length),
      );

      const signal = await analyzeUrl(url);
      if (signal) signals.push(signal);
    }

    // Detect rendering mode based on signals
    const { mode, confidence } = detectRenderingMode(signals);

    // Update project with detected rendering mode
    const detectionTimestamp = new Date();

    await persistDetectedRenderingMode(projectId, mode, detectionTimestamp);

    console.log(
      `[renderingDetect] Detected rendering mode '${mode}' (confidence: ${(confidence * 100).toFixed(1)}%) for project ${projectId}`,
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
    console.error(
      `[renderingDetect] Error processing project ${projectId}:`,
      error,
    );
    throw toJobError(error);
  }
}
