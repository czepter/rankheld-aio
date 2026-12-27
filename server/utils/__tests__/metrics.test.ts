import { afterEach, describe, expect, it } from "vitest";

import { captureLogs, type LogCapture } from "#server/test/log-capture";
import { logSseEvent } from "#server/utils/metrics";

describe("logSseEvent", () => {
  let logs: LogCapture | null = null;

  afterEach(() => {
    logs?.restore();
    logs = null;
  });

  it("emits SSE connect, disconnect, and message events at debug level", () => {
    logs = captureLogs();

    logSseEvent("connect", 42, { userId: "user-1" });
    logSseEvent("message", 42);
    logSseEvent("disconnect", 42, { userId: "user-1" });

    expect(logs.at("info")).toHaveLength(0);
    expect(logs.at("debug")).toEqual([
      expect.objectContaining({
        level: "debug",
        msg: "SSE event: connect",
        projectId: 42,
        eventType: "connect",
        userId: "user-1",
      }),
      expect.objectContaining({
        level: "debug",
        msg: "SSE event: message",
        projectId: 42,
        eventType: "message",
      }),
      expect.objectContaining({
        level: "debug",
        msg: "SSE event: disconnect",
        projectId: 42,
        eventType: "disconnect",
        userId: "user-1",
      }),
    ]);
  });
});
