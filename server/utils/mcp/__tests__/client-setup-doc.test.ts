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

  it("documents local Claude MCP server configuration", () => {
    expect(setupGuide).toContain("## Claude Local Connect");
    expect(setupGuide).toContain('"mcpServers"');
    expect(setupGuide).toContain('"strapi"');
    expect(setupGuide).toContain("@bschauer/strapi-mcp-server@2.8.0");
    expect(setupGuide).toContain('"n8n-mcp"');
    expect(setupGuide).toContain("supergateway");
    expect(setupGuide).toContain("authorization:Bearer <n8n-token>");
  });
});
