import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const setupGuide = readFileSync(
  "docs/architecture/mcp-client-setup.md",
  "utf8",
);

describe("MCP client setup guide", () => {
  it("documents ChatGPT app OAuth setup", () => {
    expect(setupGuide).toContain("## ChatGPT Apps");
    expect(setupGuide).toContain(
      "Server URL: `https://aio.rankheld.de/api/mcp`",
    );
    expect(setupGuide).toContain(
      "Client setup: Dynamic Client Registration with public-client token authentication",
    );
  });

  it("documents custom Streamable HTTP form options", () => {
    expect(setupGuide).toContain("## Custom MCP Form");
    expect(setupGuide).toMatch(/\|\s*Name\s*\|\s*`rankheld`\s*\|/);
    expect(setupGuide).toMatch(/\|\s*Transport\s*\|\s*`Streamable HTTP`\s*\|/);
    expect(setupGuide).toMatch(
      /\|\s*Bearer token environment variable\s*\|\s*`RANKHELD_MCP_TOKEN`\s*\|/,
    );
    expect(setupGuide).toMatch(
      /\|\s*Environment header\s*\|\s*`Authorization` \/ `Bearer \$\{RANKHELD_MCP_TOKEN\}`\s*\|/,
    );
  });

  it("documents API keys for clients without OAuth", () => {
    expect(setupGuide).toContain("## API keys");
    expect(setupGuide).toContain("is shown once");
    expect(setupGuide).toContain('bearer_token_env_var = "RANKHELD_MCP_TOKEN"');
  });

  it("does not document private local MCP connector configuration", () => {
    expect(setupGuide).not.toContain("/Users/christian");
    expect(setupGuide).not.toContain("n8n.czpt.de");
    expect(setupGuide).not.toContain("@bschauer/strapi-mcp-server");
    expect(setupGuide).not.toContain("authorization:Bearer <n8n-token>");
  });
});
