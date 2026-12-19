/**
 * A user's MCP API key must not reach a log line, an error report or the MCP
 * audit table, wherever in the payload it sits.
 */
import { describe, expect, it } from "vitest";

import { __createLoggerForTests, scrubMessage } from "#server/infra/logger";
import { scrubEvent } from "#server/infra/sentry";
import { createOpaqueToken } from "#server/utils/mcp/crypto";
import { buildMcpToolInvocationAudit } from "#server/utils/mcp/audit";
import {
  MCP_API_KEY_HINT_LENGTH,
  MCP_API_KEY_PREFIX,
} from "~~/shared/utils/mcp-api-keys";

// Generated as the service generates them, many times: the alphabet includes
// `-` and `_`, which a narrower pattern would stop at.
const KEYS = Array.from(
  { length: 50 },
  () => `${MCP_API_KEY_PREFIX}${createOpaqueToken(32)}`,
);
const KEY = KEYS[0]!;
const SECRET_PART = KEY.slice(MCP_API_KEY_PREFIX.length);

function logLine(
  write: (log: ReturnType<typeof __createLoggerForTests>) => void,
) {
  const lines: string[] = [];
  write(__createLoggerForTests({ write: (line: string) => lines.push(line) }));
  return lines.join("");
}

describe("API key scrubbing: logs", () => {
  it("redacts every generated key in a message", () => {
    for (const key of KEYS) {
      expect(scrubMessage(`rejected ${key}.`)).toBe("rejected rh_[REDACTED].");
    }
  });

  it("redacts keys glued to other text or cut off", () => {
    for (const text of [
      `Authorization:Bearer%20${KEY}`,
      `line\\n${KEY}`,
      `/api/mcp?x=${KEY}`,
      KEY.slice(0, 30),
    ]) {
      expect(scrubMessage(text)).not.toContain(SECRET_PART.slice(0, 20));
    }
  });

  it("redacts a key in the message, a field, a binding and an error", () => {
    const output = logLine((log) => {
      log.info(`got ${KEY}`);
      log.info({ nested: { deeply: { er: [`x ${KEY}`] } } }, "fields");
      log.child({ presented: KEY }).warn("binding");
      log.error({ err: new Error(`no such key ${KEY}`) }, "failed");
      log.info({ headers: { "x-custom": `Bearer ${KEY}` } }, "headers");
    });

    expect(output).toContain("rh_[REDACTED]");
    expect(output).not.toContain(SECRET_PART);
    // Still one parseable JSON object per line.
    for (const line of output.trim().split("\n")) JSON.parse(line);
  });

  it("keeps the stored hint readable but not a key behind it", () => {
    const hint = `rh_${SECRET_PART.slice(0, MCP_API_KEY_HINT_LENGTH)}…`;
    expect(scrubMessage(`${hint} was ${KEY}`)).toBe(
      `${hint} was rh_[REDACTED]`,
    );
  });

  it("leaves ordinary text alone", () => {
    const text = "search_console_property rh_short rankheld:project:read";
    expect(scrubMessage(text)).toBe(text);
  });
});

describe("API key scrubbing: error reports", () => {
  it("redacts a key at any depth of an event", () => {
    const cycle: Record<string, unknown> = { note: KEY };
    cycle.self = cycle;
    const event = scrubEvent({
      message: `bad key ${KEY}`,
      request: { url: `https://x.example/${KEY}`, data: KEY },
      exception: {
        values: [
          {
            value: `boom ${KEY}`,
            stacktrace: {
              frames: [{ vars: { token_: KEY, list: [{ a: { b: KEY } }] } }],
            },
          },
        ],
      },
      breadcrumbs: [{ message: KEY, data: { arguments: [[[KEY]]] } }],
      extra: { a: { b: { c: { d: { cycle, [KEY]: 1 } } } } },
    });

    const seen = new Set<unknown>();
    const serialized = JSON.stringify(event, (_key, value) => {
      if (value && typeof value === "object") {
        if (seen.has(value)) return "[cycle]";
        seen.add(value);
      }
      return value;
    });
    expect(serialized).toContain("rh_[REDACTED]");
    expect(serialized).not.toContain(SECRET_PART);
  });

  it("redacts a Bing bearer token and client secret in an event", () => {
    const bearer = "EwBwA8l6BAAUbDba3x2OMJElkF7gJ4z/VbCPEz0AAXyz1234567890abcdef";
    const clientSecret = "bing-client-secret-Zk3~Qp9vL2mN8xR5tY7uW1aB4cD6eF";
    const event = scrubEvent({
      message: `Authorization: Bearer ${bearer}`,
      request: { headers: { Authorization: `Bearer ${bearer}` } },
      extra: {
        BING_CLIENT_SECRET: clientSecret,
        headers: { authorization: `Bearer ${bearer}` },
      },
    });

    const serialized = JSON.stringify(event);
    expect(serialized).not.toContain(bearer);
    expect(serialized).not.toContain(clientSecret);
  });
});

describe("API key scrubbing: MCP audit rows", () => {
  it("redacts a key echoed by a tool, even where the summary is cut", () => {
    const audit = buildMcpToolInvocationAudit({
      userId: "u",
      clientId: "api-key:k",
      toolName: "rankheld_set_project_context",
      requestId: "1",
      scopes: [],
      status: "error",
      input: { content: KEY },
      output: { content: `${"x".repeat(200)} ${KEY}` },
      errorMessage: `insert failed for ${KEY}`,
    });

    expect(JSON.stringify(audit)).not.toContain(SECRET_PART.slice(0, 10));
  });
});
