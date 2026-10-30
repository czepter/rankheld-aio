// Static allow-list of MCP client origins we can positively identify at
// Dynamic Client Registration time. Anyone can self-register a client with
// any client_name (RFC 7591 public DCR has no identity check), so this is
// the only trust signal the consent screen can show that isn't attacker
// controlled. Extend as new first-party MCP clients show up.
// The Origin header is caller-supplied, so on its own it proves nothing: a
// script can send `Origin: https://claude.ai` with an attacker redirect_uri.
// Each entry therefore also lists the redirect origins that client really uses,
// and the badge is granted only when every registered redirect_uri is in it.
const KNOWN_MCP_CLIENTS: Record<
  string,
  { name: string; redirectOrigins: string[] }
> = {
  "https://claude.ai": {
    name: "Claude",
    redirectOrigins: ["https://claude.ai", "https://claude.com"],
  },
  "https://chatgpt.com": {
    name: "ChatGPT",
    redirectOrigins: ["https://chatgpt.com"],
  },
  "https://platform.openai.com": {
    name: "OpenAI Platform",
    redirectOrigins: ["https://platform.openai.com", "https://chatgpt.com"],
  },
};

function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function matchKnownOrigin(
  value: string | undefined,
  redirectUris: unknown,
): string | null {
  if (!value) return null;
  const origin = originOf(value);
  const client = origin ? KNOWN_MCP_CLIENTS[origin] : undefined;
  if (!client) return null;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0) return null;
  const bound = redirectUris.every((uri) => {
    const o = typeof uri === "string" ? originOf(uri) : null;
    return o !== null && client.redirectOrigins.includes(o);
  });
  return bound ? client.name : null;
}
