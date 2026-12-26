import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// RANKH-81 stage 3: every mail about a project goes to its owner, and the
// owner can switch them off. A new sender that skips the switch would keep
// mailing a muted project, so this test lists every file that sends mail and
// fails unless it asks `projectMailsAllowed` or is named below as a mail that
// is not about a project.

const root = join(process.cwd(), "server");

/** Mails that are not about a project, and why the switch does not apply. */
const NOT_PROJECT_MAIL: Record<string, string> = {
  "server/utils/auth.ts": "sign-in and verification mails of the account",
  "server/services/auth/resend-verification.ts": "verification mail",
  "server/services/spend/notify.ts": "budget warnings to instance admins",
  "server/services/serp/catch-up.ts":
    "missing rank checks of the whole instance, to its admins",
  "server/services/teams/invitations.ts":
    "an invitation goes to the person invited, not to the owner",
  "server/services/teams/team-invitations.ts":
    "an invitation goes to the person invited, not to the owner",
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" || entry.name === "node_modules"
        ? []
        : sourceFiles(path);
    }
    return /\.ts$/.test(entry.name) && !/\.(test|itest)\.ts$/.test(entry.name)
      ? [path]
      : [];
  });
}

const files = sourceFiles(root).map((path) => ({
  path: relative(process.cwd(), path),
  text: readFileSync(path, "utf8"),
}));

describe("the owner's mail switch", () => {
  const senders = files.filter(({ text }) =>
    /import\s*\{[^}]*\bsendEmail\b[^}]*\}\s*from\s*["'](#server\/emails\/send|(\.\.?\/)+emails\/send)["']/.test(
      text,
    ),
  );

  it("finds the senders it is meant to guard", () => {
    const paths = senders.map(({ path }) => path);
    for (const expected of [
      "server/services/notifications/ranking-alerts.ts",
      "server/services/notifications/ranking-summary.ts",
      "server/services/audit/notify.ts",
      "server/services/domain-metrics/notify.ts",
      "server/workers/lib/gsc-auth-expired-notification.ts",
      "server/workers/lib/bing-auth-expired-notification.ts",
      "server/workers/lib/ga-auth-expired-notification.ts",
    ]) {
      expect(paths).toContain(expected);
    }
  });

  it("is asked by every sender of a project mail", () => {
    const unguarded = senders
      .filter(({ path }) => !(path in NOT_PROJECT_MAIL))
      .filter(({ text }) => !text.includes("projectMailsAllowed("))
      .map(({ path }) => path);
    expect(unguarded).toEqual([]);
  });

  it("does not exempt a file that no longer sends mail", () => {
    const paths = new Set(senders.map(({ path }) => path));
    const stale = Object.keys(NOT_PROJECT_MAIL).filter(
      (path) => !paths.has(path),
    );
    expect(stale).toEqual([]);
  });

  it("travels with every lookup of the owner's address", () => {
    // A context that carries `ownerEmail` without `mailsEnabled` would let a
    // sender mail a muted project, because the field is all it can ask.
    const lookups = files.filter(
      ({ path, text }) =>
        path.startsWith("server/repositories/") &&
        /ownerEmail:\s*user\.email/.test(text),
    );
    expect(lookups.length).toBeGreaterThanOrEqual(6);
    const without = lookups
      .filter(
        ({ text }) => !text.includes("mailsEnabled: projects.mailsEnabled"),
      )
      .map(({ path }) => path);
    expect(without).toEqual([]);
  });
});
