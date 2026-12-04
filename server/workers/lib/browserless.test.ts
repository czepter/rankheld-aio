import { afterEach, describe, expect, it } from "vitest";
import {
  createBrowserlessPerformancePayload,
  createBrowserlessRequest,
  isBrowserlessConfigured,
} from "./browserless";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("browserless config", () => {
  it("builds self-hosted requests from BROWSERLESS_URL and BROWSERLESS_TOKEN", () => {
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;

    const request = createBrowserlessRequest("/performance");

    expect(request.url).toBe(
      "http://browserless:3000/performance?stealth=true&blockAds=true",
    );
    expect(request.headers).toEqual({ Authorization: "Bearer local-token" });
    expect(isBrowserlessConfigured()).toBe(true);
  });

  it("enables ghost launch parameters on Browserless REST calls", () => {
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;

    const request = createBrowserlessRequest("/content");

    expect(request.url).toBe(
      "http://browserless:3000/content?stealth=true&blockAds=true",
    );
  });

  it("never puts the token in the URL, so it cannot leak via logs or breadcrumbs", () => {
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;

    const request = createBrowserlessRequest("/performance");

    expect(request.url).not.toContain("local-token");
    expect(request.url).not.toContain("token=");
  });

  it("keeps Browserless Cloud API key compatibility", () => {
    delete process.env.BROWSERLESS_URL;
    delete process.env.BROWSERLESS_TOKEN;
    process.env.BROWSERLESS_API_KEY = "cloud-key";

    const request = createBrowserlessRequest("/content", {
      url: "https://example.com/",
    });

    expect(request.url).toBe(
      "https://api.browserless.io/v1/content?stealth=true&blockAds=true&url=https%3A%2F%2Fexample.com%2F",
    );
    expect(request.headers).toEqual({
      Authorization: "Bearer cloud-key",
    });
    expect(isBrowserlessConfigured()).toBe(true);
  });

  it("blocks analytics collector requests during Lighthouse performance runs", () => {
    const payload = createBrowserlessPerformancePayload("https://example.com/");

    expect(payload).toMatchObject({
      url: "https://example.com/",
      config: {
        extends: "lighthouse:default",
        settings: {
          blockedUrlPatterns: expect.arrayContaining([
            "*/api/send*",
            "*/api/collect*",
            "*.google-analytics.com/*",
            "plausible.io/api/event*",
            "*/matomo.php*",
            "*.posthog.com/*",
            "api.segment.io/*",
            "api2.amplitude.com/*",
            "*.clarity.ms/*",
          ]),
        },
      },
    });
  });
});
