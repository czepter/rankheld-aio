import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  __createLoggerForTests,
  __resetLoggerForTests,
  redactPaths,
  scrubMessage,
} from "#server/infra/logger";

/**
 * The test the logger exists to have.
 *
 * This app stores AES-256-GCM-encrypted Google refresh tokens, signs sessions
 * with BETTER_AUTH_SECRET and pays DataForSEO with credentials from the
 * environment. Structured logging turns every one of those into something that
 * can be written to stdout by accident and then shipped to a collector and
 * kept. A logger that prints a refresh token is strictly worse than the
 * console calls it replaced.
 *
 * So: build a logger from the PRODUCTION options (`__createLoggerForTests`
 * takes the same `buildOptions()` the real root logger does), push things that
 * look like real secrets through it, and assert the secret does not appear in
 * the bytes written. Asserting on the raw output rather than on the config is
 * the point — a redact path that is subtly wrong (`headers.Authorization`
 * with a capital A, say) reads fine and redacts nothing.
 */

function capture() {
  const chunks: string[] = [];
  const logger = __createLoggerForTests({
    write(chunk: string) {
      chunks.push(chunk);
    },
  });
  return { logger, output: () => chunks.join("") };
}

const SECRET = "sk-live-9f2c4b8e1d7a3056fedcba9876543210";

describe("logger redaction", () => {
  beforeEach(() => __resetLoggerForTests());
  afterEach(() => __resetLoggerForTests());

  it("redacts an invitation token of a sign-up", () => {
    const { logger, output } = capture();

    logger.info({ invitationToken: SECRET }, "top level");
    logger.info({ body: { invitationToken: SECRET } }, "nested");

    expect(output()).not.toContain(SECRET);
  });

  it("redacts a token at the top level and one level deep", () => {
    const { logger, output } = capture();

    logger.info({ token: SECRET }, "top level");
    logger.info({ gsc: { refreshToken: SECRET } }, "nested");
    logger.info({ credentials: { password: SECRET } }, "nested password");

    expect(output()).not.toContain(SECRET);
    expect(output()).toContain("[REDACTED]");
  });

  it("redacts authorization and cookie headers in every shape we log them", () => {
    const { logger, output } = capture();

    logger.info(
      {
        headers: {
          authorization: `Bearer ${SECRET}`,
          cookie: `better-auth.session_token=${SECRET}`,
          "set-cookie": [`session=${SECRET}`],
          "x-api-key": SECRET,
        },
      },
      "outbound request",
    );
    logger.info(
      { req: { headers: { authorization: `Bearer ${SECRET}` } } },
      "inbound request",
    );

    expect(output()).not.toContain(SECRET);
  });

  it("redacts the secret-bearing environment variables by name", () => {
    const { logger, output } = capture();

    logger.error(
      {
        BETTER_AUTH_SECRET: SECRET,
        GSC_TOKEN_ENC_KEY: SECRET,
        BING_CLIENT_SECRET: SECRET,
        DATAFORSEO_PASSWORD: SECRET,
        DATABASE_URL: SECRET,
      },
      "configuration dump",
    );

    expect(output()).not.toContain(SECRET);
  });

  it("strips credentials out of connection strings in the MESSAGE, which redact.paths cannot see", () => {
    const { logger, output } = capture();

    // This is the realistic case, not a contrived one: ioredis and postgres
    // put the connection string into the error message, and `err.message` is
    // the single most commonly logged value in this codebase.
    logger.error(
      "connect ECONNREFUSED for redis://default:hunter2@redis.internal:6379",
    );
    logger.error(
      { context: "startup" },
      "postgres://app_user:s3cr3t-pw@db.internal:5432/rankheld is unreachable",
    );

    const written = output();
    expect(written).not.toContain("hunter2");
    expect(written).not.toContain("s3cr3t-pw");
    expect(written).toContain("[REDACTED]@");
    // The host survives, because without it the line is useless.
    expect(written).toContain("redis.internal");
  });

  it("redacts a Bing access token in a header object and in the message", () => {
    const { logger, output } = capture();

    logger.warn(
      { headers: { authorization: `Bearer ${SECRET}` } },
      `Bing call failed with Authorization: Bearer ${SECRET}`,
    );

    expect(output()).not.toContain(SECRET);
  });

  it("strips bearer tokens out of the message", () => {
    const { logger, output } = capture();

    logger.warn(`upstream rejected Authorization: Bearer ${SECRET}`);

    expect(output()).not.toContain(SECRET);
  });

  it("leaves ordinary operational fields alone", () => {
    const { logger, output } = capture();

    logger.info(
      { projectId: 42, jobId: "gsc-backfill-7", durationMs: 1234 },
      "job completed",
    );

    const written = output();
    expect(written).toContain('"projectId":42');
    expect(written).toContain('"jobId":"gsc-backfill-7"');
    expect(written).not.toContain("[REDACTED]");
  });

  it("has no duplicate redact paths — pino throws on those at construction", () => {
    expect(new Set(redactPaths).size).toBe(redactPaths.length);
  });

  it("strips credentials carried in a URL query string", () => {
    // The real leak: Browserless request URLs reached the error tracker with a
    // live token in `?token=`, which neither the URL-credential nor the bearer
    // pattern matches.
    const scrubbed = scrubMessage(
      `POST http://browserless:3000/performance?stealth=true&token=${SECRET}&blockAds=true failed`,
    );

    expect(scrubbed).not.toContain(SECRET);
    expect(scrubbed).toContain("token=[REDACTED]");
    // Non-secret params still survive — they are what makes the line useful.
    expect(scrubbed).toContain("stealth=true");
    expect(scrubbed).toContain("blockAds=true");
  });

  it("strips other credential-shaped query params", () => {
    expect(
      scrubMessage(`https://api.example.com/v1/run?api_key=${SECRET}`),
    ).not.toContain(SECRET);
    expect(
      scrubMessage(`https://api.example.com/v1/run?access_token=${SECRET}`),
    ).not.toContain(SECRET);
  });

  it("scrubMessage is a no-op on text with nothing to hide", () => {
    expect(scrubMessage("discovered 412 pages")).toBe("discovered 412 pages");
    expect(scrubMessage("fetched https://example.com/sitemap.xml")).toBe(
      "fetched https://example.com/sitemap.xml",
    );
  });
});
