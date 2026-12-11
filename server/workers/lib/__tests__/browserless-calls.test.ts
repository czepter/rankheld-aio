import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderContent, runLighthouse } from "../browserless";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) => [
    {
      address: host === "internal.test" ? "10.0.0.5" : "93.184.216.34",
      family: 4,
    },
  ]),
}));

const renderPageMock = vi.hoisted(() => vi.fn());
vi.mock("../browser-render", () => ({ renderPage: renderPageMock }));

const lighthouseMock = vi.hoisted(() => vi.fn());
vi.mock("../lighthouse-process", () => ({
  runInLighthouseProcess: lighthouseMock,
}));

beforeEach(() => {
  process.env.BROWSERLESS_URL = "http://browserless:3000/";
  process.env.BROWSERLESS_TOKEN = "local-token";
  lighthouseMock.mockReset();
  renderPageMock.mockReset();
});

describe("Browserless calls", () => {
  it("renders over a WebSocket, with the token in a header only", async () => {
    renderPageMock.mockResolvedValue({ html: "<html></html>" });

    await expect(renderContent("https://example.com/")).resolves.toEqual({
      html: "<html></html>",
    });
    expect(renderPageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: "ws://browserless:3000/?stealth=true&blockAds=true",
        headers: { Authorization: "Bearer local-token" },
        url: "https://example.com/",
      }),
    );
  });

  it("names the timeout when a render takes too long", async () => {
    renderPageMock.mockImplementation(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
    );

    await expect(
      renderContent("https://example.com/", { timeoutMs: 10 }),
    ).rejects.toThrow("Browserless request timeout");
  });

  it.each([
    ["http://internal.test/", "PRIVATE_IP_DETECTED"],
    ["http://169.254.169.254/", "PRIVATE_IP_DETECTED"],
    ["https://example.com:8443/", "PORT_NOT_ALLOWED"],
    ["http://redis:6379/", "PORT_NOT_ALLOWED"],
  ])("never hands %s to the browser", async (url, code) => {
    await expect(renderContent(url)).rejects.toMatchObject({ code });
    await expect(runLighthouse(url)).rejects.toMatchObject({ code });
    expect(lighthouseMock).not.toHaveBeenCalled();
    expect(renderPageMock).not.toHaveBeenCalled();
  });

  /** Runs until its signal aborts, as the child process does. */
  const untilAborted = (_job: unknown, signal: AbortSignal) =>
    new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );

  it("runs Lighthouse against the browser's WebSocket", async () => {
    lighthouseMock.mockResolvedValue({ audits: {} });

    await expect(runLighthouse("https://example.com/")).resolves.toEqual({
      audits: {},
    });
    expect(lighthouseMock).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: "ws://browserless:3000/?stealth=true&blockAds=true",
        headers: { Authorization: "Bearer local-token" },
        url: "https://example.com/",
      }),
      expect.any(AbortSignal),
    );
  });

  it("opens one browser at a time, and counts the timeout from the start of a run", async () => {
    lighthouseMock.mockImplementation(untilAborted);
    renderPageMock.mockImplementation(({ signal }: { signal: AbortSignal }) =>
      untilAborted(null, signal),
    );

    const outcomes = Promise.allSettled([
      runLighthouse("https://example.com/", "mobile", { timeoutMs: 300 }),
      renderContent("https://example.com/", { timeoutMs: 300 }),
      runLighthouse("https://example.com/", "mobile", { timeoutMs: 300 }),
    ]);
    await vi.waitFor(() => expect(lighthouseMock).toHaveBeenCalledTimes(1));
    expect(renderPageMock).not.toHaveBeenCalled();

    for (const outcome of await outcomes) {
      expect(outcome).toMatchObject({
        status: "rejected",
        reason: expect.objectContaining({
          message: expect.stringContaining("Browserless request timeout"),
        }),
      });
    }
    // Each got a run of its own, not a timeout used up while waiting.
    expect(renderPageMock).toHaveBeenCalledTimes(1);
    expect(lighthouseMock).toHaveBeenCalledTimes(2);
  });

  it("lets a caller give up while it waits for the browser", async () => {
    lighthouseMock.mockImplementation(untilAborted);
    const first = runLighthouse("https://example.com/", "mobile", {
      timeoutMs: 300,
    });
    first.catch(() => {});
    await vi.waitFor(() => expect(lighthouseMock).toHaveBeenCalledTimes(1));

    const abort = new AbortController();
    const waiting = renderContent("https://example.com/", {
      signal: abort.signal,
    });
    abort.abort(new Error("run cancelled"));

    await expect(waiting).rejects.toThrow("run cancelled");
    await expect(first).rejects.toThrow("Browserless request timeout");
    expect(renderPageMock).not.toHaveBeenCalled();
  });
});
