import { afterEach, describe, expect, it } from "vitest";
import {
  createBrowserlessContentPayload,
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
      "http://browserless:3000/performance?stealth=true&blockAds=true&token=local-token",
    );
    expect(request.headers).toEqual({});
    expect(isBrowserlessConfigured()).toBe(true);
  });

  it("enables ghost launch parameters on Browserless REST calls", () => {
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;

    const request = createBrowserlessRequest("/content");

    expect(request.url).toBe(
      "http://browserless:3000/content?stealth=true&blockAds=true&token=local-token",
    );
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

  it("rejects analytics collector requests from rendered page visits", () => {
    const payload = createBrowserlessContentPayload({
      url: "https://example.com/",
    });

    expect(payload).toMatchObject({
      url: "https://example.com/",
      rejectRequestPattern: expect.arrayContaining([
        "/\\/api\\/send(?:[?#].*)?$",
        "/\\/api\\/collect(?:[?#].*)?$",
        "/https?:\\/\\/([^/]+\\.)?google-analytics\\.com\\/(?:g\\/)?collect(?:[?#].*)?$/",
        "/https?:\\/\\/plausible\\.io\\/api\\/event(?:[?#].*)?$/",
        "/\\/matomo\\.php(?:[?#].*)?$/",
        "/https?:\\/\\/[^/]*(?:posthog\\.com|posthog\\.host)\\/(?:capture|batch|i\\/v0\\/e)(?:[?#].*)?$/",
        "/https?:\\/\\/api\\.segment\\.io\\/v1\\//",
        "/https?:\\/\\/api(?:2|\\.eu)?\\.amplitude\\.com\\//",
        "/https?:\\/\\/[^/]*\\.clarity\\.ms\\//",
      ]),
    });
  });

  it("blocks analytics collector requests during Lighthouse performance runs", () => {
    const payload = createBrowserlessPerformancePayload("https://example.com/");

    expect(payload).toMatchObject({
      url: "https://example.com/",
      rejectRequestPattern: expect.arrayContaining([
        "/\\/api\\/send(?:[?#].*)?$",
        "/\\/api\\/collect(?:[?#].*)?$",
        "/https?:\\/\\/([^/]+\\.)?google-analytics\\.com\\/(?:g\\/)?collect(?:[?#].*)?$/",
        "/https?:\\/\\/plausible\\.io\\/api\\/event(?:[?#].*)?$/",
        "/\\/matomo\\.php(?:[?#].*)?$/",
        "/https?:\\/\\/[^/]*(?:posthog\\.com|posthog\\.host)\\/(?:capture|batch|i\\/v0\\/e)(?:[?#].*)?$/",
        "/https?:\\/\\/api\\.segment\\.io\\/v1\\//",
        "/https?:\\/\\/api(?:2|\\.eu)?\\.amplitude\\.com\\//",
        "/https?:\\/\\/[^/]*\\.clarity\\.ms\\//",
      ]),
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
