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

const fetchMock = vi.fn();

beforeEach(() => {
  process.env.BROWSERLESS_URL = "http://browserless:3000/";
  process.env.BROWSERLESS_TOKEN = "local-token";
  fetchMock.mockReset();
  renderPageMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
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
    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderPageMock).not.toHaveBeenCalled();
  });
});
