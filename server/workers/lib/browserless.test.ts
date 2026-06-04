import { afterEach, describe, expect, it } from "vitest";
import {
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
      "http://browserless:3000/performance?token=local-token",
    );
    expect(request.headers).toEqual({});
    expect(isBrowserlessConfigured()).toBe(true);
  });

  it("keeps Browserless Cloud API key compatibility", () => {
    delete process.env.BROWSERLESS_URL;
    delete process.env.BROWSERLESS_TOKEN;
    process.env.BROWSERLESS_API_KEY = "cloud-key";

    const request = createBrowserlessRequest("/content", {
      url: "https://example.com/",
    });

    expect(request.url).toBe(
      "https://api.browserless.io/v1/content?url=https%3A%2F%2Fexample.com%2F",
    );
    expect(request.headers).toEqual({
      Authorization: "Bearer cloud-key",
    });
    expect(isBrowserlessConfigured()).toBe(true);
  });
});
