// Static allow-list of MCP client origins we can positively identify at
// Dynamic Client Registration time. Anyone can self-register a client with
// any client_name (RFC 7591 public DCR has no identity check), so this is
// the only trust signal the consent screen can show that isn't attacker
// controlled. Extend as new first-party MCP clients show up.
const KNOWN_MCP_CLIENT_ORIGINS: Record<string, string> = {
  "https://claude.ai": "Claude",
  "https://chatgpt.com": "ChatGPT",
  "https://platform.openai.com": "OpenAI Platform",
};

export function matchKnownOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return KNOWN_MCP_CLIENT_ORIGINS[new URL(value).origin] ?? null;
  } catch {
    return null;
  }
}
