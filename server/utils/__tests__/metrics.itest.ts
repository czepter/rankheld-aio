import { beforeEach, describe, it, expect } from "vitest";
import {
  recordWorkerStart,
  recordWorkerComplete,
  recordWorkerFailure,
  recordSseConnection,
  recordSseDisconnect,
  recordCacheHit,
  recordCacheMiss,
  getMetricsSnapshot,
  resetMetricCounters,
  structuredLog,
  logWorkerEvent,
  logSseEvent,
  logCacheOperation,
} from "../metrics";

describe("Metrics System", () => {
  // These counters live in Redis, so truncateAll() never cleared them and
  // whatever an earlier integration file recorded was still here. That is
  // real cross-file shared state; it just never went red, because the ratio
  // assertion below used to guard itself with `if (total > 0)` and so
  // stopped asserting precisely when the state was dirty.
  beforeEach(async () => {
    await resetMetricCounters();
  });

  describe("Worker metrics", () => {
    it("should record worker start", async () => {
      await recordWorkerStart("test-queue");
      expect(true).toBe(true); // No throw = success
    });

    it("should record worker completion", async () => {
      await recordWorkerComplete("test-queue", 1000);
      expect(true).toBe(true);
    });

    it("should record worker failure", async () => {
      await recordWorkerFailure("test-queue");
      expect(true).toBe(true);
    });
  });

  describe("SSE metrics", () => {
    it("should record SSE connection", async () => {
      await recordSseConnection(1);
      expect(true).toBe(true);
    });

    it("should record SSE disconnection", async () => {
      await recordSseDisconnect(1);
      expect(true).toBe(true);
    });
  });

  describe("Cache metrics", () => {
    it("should record cache hit", async () => {
      await recordCacheHit("test-key");
      expect(true).toBe(true);
    });

    it("should record cache miss", async () => {
      await recordCacheMiss("test-key");
      expect(true).toBe(true);
    });
  });

  describe("Metrics snapshot", () => {
    it("should get metrics snapshot", async () => {
      const metrics = await getMetricsSnapshot();

      expect(metrics).toHaveProperty("queueMetrics");
      expect(metrics).toHaveProperty("sseMetrics");
      expect(metrics).toHaveProperty("cacheMetrics");
      expect(metrics).toHaveProperty("timestamp");

      // Verify structure
      expect(typeof metrics.sseMetrics.activeConnections).toBe("number");
      expect(typeof metrics.cacheMetrics.hitRatio).toBe("number");
    });

    it("should have correct cache hit ratio calculation", async () => {
      // With the counters reset, this suite owns them, so the ratio can be
      // asserted outright against known inputs instead of the old
      // `if (total > 0)` branch that made the test optional.
      await recordCacheHit("ratio-key-a");
      await recordCacheHit("ratio-key-b");
      await recordCacheHit("ratio-key-c");
      await recordCacheMiss("ratio-key-d");

      const metrics = await getMetricsSnapshot();

      expect(metrics.cacheMetrics.hitCount).toBe(3);
      expect(metrics.cacheMetrics.missCount).toBe(1);
      expect(metrics.cacheMetrics.hitRatio).toBe(0.75);
    });

    it("reports a zero ratio, not NaN, when nothing has been recorded", async () => {
      const metrics = await getMetricsSnapshot();

      expect(metrics.cacheMetrics.hitCount).toBe(0);
      expect(metrics.cacheMetrics.missCount).toBe(0);
      expect(metrics.cacheMetrics.hitRatio).toBe(0);
    });
  });

  describe("Structured logging", () => {
    it("should log structured messages without throwing", () => {
      expect(() => {
        structuredLog("info", "Test message", { key: "value" });
        structuredLog("warn", "Warning message", { code: 500 });
        structuredLog("error", "Error message", { error: "test" });
        structuredLog("debug", "Debug message", { debug: true });
      }).not.toThrow();
    });

    it("should log worker events without throwing", () => {
      expect(() => {
        logWorkerEvent("test-queue", "start", { jobId: "123" });
        logWorkerEvent("test-queue", "complete", { durationMs: 1000 });
        logWorkerEvent("test-queue", "failure", { error: "timeout" });
      }).not.toThrow();
    });

    it("should log SSE events without throwing", () => {
      expect(() => {
        logSseEvent("connect", 1, { userId: "user-123" });
        logSseEvent("disconnect", 1, { reason: "idle" });
        logSseEvent("message", 1, { eventType: "update" });
      }).not.toThrow();
    });

    it("should log cache operations without throwing", () => {
      expect(() => {
        logCacheOperation("hit", "cache-key", 10);
        logCacheOperation("miss", "cache-key", 5);
      }).not.toThrow();
    });
  });
});
