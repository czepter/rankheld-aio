// A local demo of project members: owner, editor, viewer, an open and an expired
// invitation, with `teams.enabled` on. For looking at the interface only.
//
//   DEMO_DATABASE_URL=postgres://app:app@127.0.0.1:15433/rankheld_demo pnpm db:seed-team-demo
//   DATABASE_URL=$DEMO_DATABASE_URL pnpm dev
//
// It writes to DEMO_DATABASE_URL only, and only into a local database whose name
// ends in `_demo` and that has no account yet. It never reads DATABASE_URL: the
// connection below is its own, and `#server/db` is not imported (see AGENTS.md).

import { randomBytes, randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { runMigrations } from "../server/db/run-migrations";
import {
  account,
  instanceSettings,
  performanceAnnotations,
  projectInvitations,
  projectMembers,
  projects,
  serpKeywords,
  trackedCompetitors,
  trackedKeywords,
  user,
} from "../server/db/schema.postgres";
import { newInvitationToken } from "../server/services/teams/invitation-token";

const DAY = 86_400_000;

function demoUrl(): string {
  const value = process.env.DEMO_DATABASE_URL;
  if (!value) throw new Error("Set DEMO_DATABASE_URL.");
  const url = new URL(value);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("DEMO_DATABASE_URL has to point at this machine.");
  }
  if (!url.pathname.endsWith("_demo")) {
    throw new Error("The database name has to end in _demo.");
  }
  return value;
}

async function main() {
  const url = demoUrl();
  const base = process.env.DEMO_BASE_URL ?? "http://127.0.0.1:9999";
  await runMigrations(url);

  const client = postgres(url, { max: 1 });
  const db = drizzle(client);
  try {
    if ((await db.select({ id: user.id }).from(user).limit(1)).length > 0) {
      throw new Error(
        "This database already has accounts. Start with a new one.",
      );
    }

    const password = randomBytes(9).toString("base64url");
    const hash = await hashPassword(password);
    const person = async (name: string, email: string) => {
      const id = randomUUID();
      const now = new Date();
      await db
        .insert(user)
        .values({ id, name, email, emailVerified: true, locale: "de" });
      await db.insert(account).values({
        id: randomUUID(),
        accountId: id,
        providerId: "credential",
        userId: id,
        password: hash,
        createdAt: now,
        updatedAt: now,
      });
      return id;
    };

    const owner = await person("Olivia Owner", "owner@example.com");
    const editor = await person("Erik Editor", "editor@example.com");
    const viewer = await person("Vera Viewer", "viewer@example.com");
    await person("Nils Neu", "neu@example.com");

    const [project] = await db
      .insert(projects)
      .values({
        userId: owner,
        name: "Demo Shop",
        rootUrl: "https://example.com",
      })
      .returning({ id: projects.id, cuid: projects.cuid });
    const projectId = project!.id;

    await db.insert(projectMembers).values([
      { projectId, userId: editor, role: "editor", invitedBy: owner },
      { projectId, userId: viewer, role: "viewer", invitedBy: owner },
    ]);

    const invite = async (
      email: string,
      role: "editor" | "viewer",
      expiresAt: Date,
    ) => {
      const { token, sha256 } = newInvitationToken();
      await db.insert(projectInvitations).values({
        projectId,
        email,
        role,
        tokenSha256: sha256,
        expiresAt,
        invitedBy: owner,
      });
      return `${base}/invite/${token}`;
    };
    const inWeek = new Date(Date.now() + 7 * DAY);
    const open = await invite("neu@example.com", "viewer", inWeek);
    const signUp = await invite("gast@example.com", "editor", inWeek);
    const expired = await invite(
      "spaet@example.com",
      "viewer",
      new Date(Date.now() - DAY),
    );

    for (const keyword of ["laufschuhe", "trailschuhe", "laufsocken"]) {
      const [serp] = await db
        .insert(serpKeywords)
        .values({
          keyword,
          normalizedKeyword: keyword,
          locationCode: 2276,
          languageCode: "de",
        })
        .returning({ id: serpKeywords.id });
      await db.insert(trackedKeywords).values({
        projectId,
        serpKeywordId: serp!.id,
        keyword,
        normalizedKeyword: keyword,
      });
    }
    await db
      .insert(trackedCompetitors)
      .values({ projectId, domain: "example.org", label: "Mitbewerber" });
    await db.insert(performanceAnnotations).values(
      [
        { days: 12, note: "Neue Kategorieseiten online" },
        { days: 3, note: "Titel der Startseite geändert" },
      ].map(({ days, note }) => ({
        projectId,
        userId: owner,
        date: new Date(Date.now() - days * DAY).toISOString().slice(0, 10),
        note,
      })),
    );

    await db
      .insert(instanceSettings)
      .values({ key: "teams.enabled", value: true })
      .onConflictDoUpdate({
        target: instanceSettings.key,
        set: { value: true },
      });

    console.log(`
Demo ready. Password for every account: ${password}

  Besitzer     owner@example.com
  Bearbeiter   editor@example.com
  Leser        viewer@example.com
  Eingeladen   neu@example.com (account, not yet a member)

  Project      ${base}/project/${project!.cuid}
  Members      ${base}/project/${project!.cuid}/settings/members

  Open invitation, existing account   ${open}
  Open invitation, sign-up first      ${signUp}   (gast@example.com)
  Expired invitation                  ${expired}
`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
