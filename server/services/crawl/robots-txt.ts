/**
 * robots.txt per RFC 9309. Pure: text in, rules out.
 */

export type RobotsRule = { allow: boolean; pattern: string };

/** Rules per lower-cased product token; `*` is its own token. */
export type RobotsRules = Map<string, RobotsRule[]>;

function productToken(value: string): string {
  return value.split(/[\s/]/, 1)[0]!.toLowerCase();
}

export function parseRobotsTxt(text: string): RobotsRules {
  const groups: RobotsRules = new Map();
  let agents: string[] = [];
  // Consecutive User-agent lines share one group; the first rule closes it.
  let collectingAgents = false;

  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const line = rawLine.split("#", 1)[0]!.trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;

    const directive = match[1]!.toLowerCase();
    const value = match[2]!.trim();

    if (directive === "user-agent") {
      if (!collectingAgents) agents = [];
      collectingAgents = true;
      const token = productToken(value);
      if (!token) continue;
      agents.push(token);
      if (!groups.has(token)) groups.set(token, []);
      continue;
    }

    if (directive !== "allow" && directive !== "disallow") continue;
    collectingAgents = false;
    // An empty value is a rule that matches nothing.
    if (!value) continue;

    for (const agent of agents) {
      groups.get(agent)!.push({ allow: directive === "allow", pattern: value });
    }
  }

  return groups;
}

/** Brings a pattern and a path to the same percent-encoding. */
function normalizeEncoding(value: string): string {
  return value
    .replace(/\P{ASCII}+/gu, (run) => encodeURIComponent(run))
    .replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
}

/**
 * Whether a robots path pattern matches: a prefix match in which `*` stands for
 * any sequence and a final `$` anchors the end.
 *
 * Matched segment by segment rather than through a RegExp: the pattern comes
 * from a remote file, and many `*` in one expression backtrack badly.
 */
export function matchPattern(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = normalizeEncoding(
    anchored ? pattern.slice(0, -1) : pattern,
  ).split("*");
  const target = normalizeEncoding(path);

  const first = parts.shift()!;
  if (!target.startsWith(first)) return false;
  let position = first.length;
  if (parts.length === 0) return !anchored || position === target.length;

  const last = anchored ? parts.pop()! : undefined;
  for (const part of parts) {
    const found = target.indexOf(part, position);
    if (found === -1) return false;
    position = found + part.length;
  }

  return (
    last === undefined ||
    (target.length - last.length >= position && target.endsWith(last))
  );
}

/**
 * The first of `agentTokens` with a group of its own decides, else `*`; the
 * rules of `*` are never mixed into a named group. The longest matching pattern
 * wins, and `allow` wins a tie.
 */
export function isAllowed(
  rules: RobotsRules,
  agentTokens: string[],
  url: string,
): boolean {
  const { pathname, search } = new URL(url);
  if (pathname === "/robots.txt") return true;

  const token = agentTokens
    .map((agent) => agent.toLowerCase())
    .find((agent) => rules.has(agent));
  const group = rules.get(token ?? "*") ?? [];

  let best: RobotsRule | undefined;
  for (const rule of group) {
    if (!matchPattern(rule.pattern, pathname + search)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow)
    ) {
      best = rule;
    }
  }

  return best?.allow ?? true;
}
