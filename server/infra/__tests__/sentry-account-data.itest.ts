/*
 * A real database error, sent through the real SDK with the app's own
 * options, intercepted by a test transport: nothing goes over the network.
 * The envelope that would have been sent carries no account data (RANKH-125).
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { user } from "#server/db/schema.postgres";
import { __resetEnvCacheForTests } from "#server/infra/env";
import { redactError } from "#server/infra/redact-path";
import {
  __getSentryForTests,
  __resetSentryForTests,
  captureError,
  flushErrorTracking,
  initErrorTracking,
} from "#server/infra/sentry";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const sent = vi.hoisted(() => [] as string[]);

vi.mock("@sentry/node", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sentry/node")>();
  return {
    ...actual,
    init: (options: Parameters<typeof actual.init>[0]) =>
      actual.init({
        ...options,
        transport: (transportOptions) =>
          actual.createTransport(transportOptions, async (request) => {
            sent.push(
              typeof request.body === "string"
                ? request.body
                : new TextDecoder().decode(request.body),
            );
            return { statusCode: 200 };
          }),
      }),
  };
});

/* Invented test data. */
const USER_ID = "Qx7pLm2Rt9Vw4Yz8Ab3Cd6Ef1Gh5Jk0N";
const OTHER_ID = "Bc4dEf5gHi6jKl7mNo8pQr9sTu0vWx1Y";
const EMAIL = "erika.musterfrau@beispiel-test.de";
const NAME = "Erika Musterfrau";
const OTHER_NAME = "Max Mustermann";

/* An envelope is a header line, then item header and payload lines in turn. */
function itemTypes(body: string): string[] {
  return body
    .split("\n")
    .slice(1)
    .filter((_line, index) => index % 2 === 0)
    .flatMap((line) => {
      try {
        const header = JSON.parse(line) as { type?: string };
        return header.type ? [header.type] : [];
      } catch {
        return [];
      }
    });
}

describeIntegration("error events from a database error", () => {
  beforeAll(async () => {
    // A DSN nobody listens on; the transport above replaces the network.
    vi.stubEnv("SENTRY_DSN", "http://public@127.0.0.1:9/1");
    __resetEnvCacheForTests();
    __resetSentryForTests();
    await expect(initErrorTracking("server")).resolves.toBe(true);
  });

  afterAll(async () => {
    await __getSentryForTests()?.close(2_000);
    __resetSentryForTests();
    vi.unstubAllEnvs();
    __resetEnvCacheForTests();
  });

  beforeEach(() => {
    sent.length = 0;
  });

  it("carry no e-mail address, name or user id, and keep the cause", async () => {
    await withCleanDb(async () => {
      await db
        .insert(user)
        .values({ id: USER_ID, name: NAME, email: EMAIL, emailVerified: true });

      const error = await db
        .insert(user)
        .values({
          id: OTHER_ID,
          name: OTHER_NAME,
          email: EMAIL,
          emailVerified: true,
        })
        .then(
          () => null,
          (err: unknown) => err,
        );
      expect(error).toBeInstanceOf(Error);

      // postgres.js names its fields `table_name`, `constraint_name`.
      const cause = (error as Error).cause as {
        code: string;
        constraint_name: string;
        table_name: string;
        detail: string;
      };
      // The database really quoted the values back.
      expect(cause.detail).toContain(EMAIL);
      expect((error as Error).message).toContain(OTHER_NAME);

      // As the request plugin reports it, with the database's own fields.
      captureError(redactError(error), {
        requestId: "req-125",
        tags: { method: "PATCH", path: `/api/admin/users/${USER_ID}` },
        extra: {
          code: cause.code,
          table: cause.table_name,
          constraint: cause.constraint_name,
          detail: cause.detail,
          params: (error as { params?: unknown }).params,
        },
      });
      await flushErrorTracking();

      // With a release set, the SDK also sends a session envelope (on CI the
      // release comes from GITHUB_SHA). Every envelope must be clean; exactly
      // one of them carries the event.
      const events = sent.filter((body) => itemTypes(body).includes("event"));
      expect(events).toHaveLength(1);
      expect(
        sent
          .flatMap(itemTypes)
          .filter((type) => type !== "event" && type !== "session"),
      ).toEqual([]);
      const envelope = sent.join("\n");
      const eventEnvelope = events[0]!;

      for (const value of [
        EMAIL,
        encodeURIComponent(EMAIL),
        NAME,
        OTHER_NAME,
        "Musterfrau",
        "Mustermann",
        USER_ID,
        OTHER_ID,
      ]) {
        expect(envelope).not.toContain(value);
      }

      const event = JSON.parse(eventEnvelope.split("\n")[2]!) as {
        exception: {
          values: {
            type: string;
            value: string;
            stacktrace?: { frames: unknown[] };
          }[];
        };
        tags: Record<string, string>;
        contexts: { extra: Record<string, string> };
      };
      // postgres.js raises a PostgresError; Drizzle wraps it in an Error
      // named plain "Error" whose message holds the query.
      const types = event.exception.values.map((value) => value.type);
      expect(types).toEqual(["PostgresError", "Error"]);

      const drizzle = event.exception.values.find((value) =>
        value.value.startsWith("Failed query:"),
      )!;
      expect(drizzle.value).toMatch(
        /^Failed query: insert into "user" \(.*"email".*\) values \(\$1, \$2, \$3/,
      );
      expect(drizzle.value).toContain("params: [REDACTED]");
      expect(drizzle.stacktrace?.frames.length).toBeGreaterThan(0);

      // The pg error, linked as the cause, names the constraint.
      expect(envelope).toContain(
        'duplicate key value violates unique constraint \\"user_email_unique\\"',
      );

      expect(event.contexts.extra).toMatchObject({
        code: "23505",
        table: "user",
        constraint: "user_email_unique",
        detail: "Key (email)=([REDACTED]) already exists.",
        params: "[REDACTED]",
      });
      expect(event.tags).toMatchObject({
        requestId: "req-125",
        method: "PATCH",
        path: "/api/admin/users/[user]",
        entryPoint: "server",
      });
    });
  });
});
