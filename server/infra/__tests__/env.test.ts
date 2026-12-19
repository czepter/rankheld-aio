import { describe, expect, it } from "vitest";

import { EnvValidationError, parseServerEnv } from "#server/infra/env";

const valid = {
  DATABASE_URL: "postgres://app:app@localhost:5432/app",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_URL: "http://localhost:9999",
} satisfies NodeJS.ProcessEnv;

describe("parseServerEnv", () => {
  it("accepts an environment with only the required variables", () => {
    const env = parseServerEnv(valid);

    expect(env.REDIS_URL).toBe("redis://localhost:6379");
    expect(env.DATAFORSEO_LOGIN).toBeUndefined();
    expect(env.GSC_TOKEN_ENC_KEY).toBeUndefined();
  });

  it("reports every missing variable at once, not one per restart", () => {
    let caught: unknown;
    try {
      parseServerEnv({});
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EnvValidationError);
    const issues = (caught as EnvValidationError).issues;
    expect(issues).toHaveLength(3);
    expect(issues).toEqual(
      expect.arrayContaining([
        "DATABASE_URL is missing",
        "REDIS_URL is missing",
        "BETTER_AUTH_URL is missing",
      ]),
    );
  });

  describe("entry-point requirements", () => {
    it("requires BETTER_AUTH_SECRET for the Nitro server", () => {
      expect(() => parseServerEnv(valid, "server")).toThrow(
        /BETTER_AUTH_SECRET is missing \(required by the server process\)/,
      );
      expect(() =>
        parseServerEnv({ ...valid, BETTER_AUTH_SECRET: "s" }, "server"),
      ).not.toThrow();
    });

    it("does not require BETTER_AUTH_SECRET for the worker process", () => {
      // The prod/CI/Coolify compose files pass it to `app` and not to
      // `worker`, because nothing reachable from server/workers/index.ts
      // reads it. Requiring it here would break those containers at boot.
      expect(() => parseServerEnv(valid, "worker")).not.toThrow();
    });

    it("reports schema and entry-point problems together", () => {
      let caught: unknown;
      try {
        parseServerEnv({ REDIS_URL: "redis://localhost:6379" }, "server");
      } catch (error) {
        caught = error;
      }

      expect((caught as EnvValidationError).issues).toEqual(
        expect.arrayContaining([
          "DATABASE_URL is missing",
          "BETTER_AUTH_URL is missing",
          "BETTER_AUTH_SECRET is missing (required by the server process)",
        ]),
      );
    });
  });

  it("treats an empty value as unset", () => {
    // `.env.example` ships `OG_IMAGE_SECRET=`, and a half-filled .env produces
    // the same for required variables. An empty string must be reported as
    // missing rather than accepted or reported as "too small".
    expect(() => parseServerEnv({ ...valid, REDIS_URL: "  " })).toThrow(
      /REDIS_URL is missing/,
    );
    expect(
      parseServerEnv({ ...valid, OG_IMAGE_SECRET: "" }).OG_IMAGE_SECRET,
    ).toBeUndefined();
  });

  it("format-checks optional variables that are present", () => {
    expect(() =>
      parseServerEnv({ ...valid, GSC_TOKEN_ENC_KEY: "not-hex" }),
    ).toThrow(/GSC_TOKEN_ENC_KEY: must be 64 hex characters/);

    expect(
      parseServerEnv({
        ...valid,
        GSC_TOKEN_ENC_KEY: "00".repeat(32),
      }).GSC_TOKEN_ENC_KEY,
    ).toBe("00".repeat(32));
  });

  it("treats the Bing OAuth client as optional", () => {
    const env = parseServerEnv(valid);
    expect(env.BING_CLIENT_ID).toBeUndefined();
    expect(env.BING_CLIENT_SECRET).toBeUndefined();

    const set = parseServerEnv({
      ...valid,
      BING_CLIENT_ID: "client",
      BING_CLIENT_SECRET: "secret",
    });
    expect(set.BING_CLIENT_ID).toBe("client");
    expect(set.BING_CLIENT_SECRET).toBe("secret");
  });

  it("coerces numeric variables", () => {
    expect(parseServerEnv({ ...valid, DB_POOL_MAX: "1" }).DB_POOL_MAX).toBe(1);
    expect(() => parseServerEnv({ ...valid, DB_POOL_MAX: "0" })).toThrow(
      /DB_POOL_MAX/,
    );
  });

  it("ignores variables it does not know about", () => {
    // process.env carries the whole shell. An unknown key must not be an error.
    expect(() => parseServerEnv({ ...valid, PATH: "/usr/bin" })).not.toThrow();
  });
});
