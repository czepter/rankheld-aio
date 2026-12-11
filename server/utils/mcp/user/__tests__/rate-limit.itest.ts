import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  MCP_REQUESTS_PER_MINUTE,
  mcpRetryAfterSeconds,
} from "#server/utils/mcp/user/rate-limit";

describe.skipIf(!process.env.REDIS_URL)("MCP request rate limit", () => {
  it("refuses a user after the limit and leaves others alone", async () => {
    const user = randomUUID();

    const answers = [];
    for (let i = 0; i < MCP_REQUESTS_PER_MINUTE + 20; i += 1) {
      answers.push(await mcpRetryAfterSeconds(user));
    }

    expect(answers[0]).toBeNull();
    expect(answers[MCP_REQUESTS_PER_MINUTE - 1]).toBeNull();
    expect(answers.at(-1)).toBeGreaterThan(0);
    expect(await mcpRetryAfterSeconds(randomUUID())).toBeNull();
  });
});
