/* Account data must not reach the error tracker (RANKH-125). */
import { describe, expect, it } from "vitest";

import { scrubAccountText } from "#server/infra/scrub-account-data";
import { scrubEvent } from "#server/infra/sentry";

/* Invented test data. */
const EMAIL = "erika.musterfrau@beispiel-test.de";
const NAME = "Erika Musterfrau";
const USER_ID = "Qx7pLm2Rt9Vw4Yz8Ab3Cd6Ef1Gh5Jk0N";
const MCP_KEY = "rh_Zk3qp9vL2mN8xR5tY7uW1aB4cD6eF0gH2iJ4kL6mN8o";
const INVITE_TOKEN = "Zk3qp9vL2mN8xR5tY7uW1aB4cD6eF0gH2iJ4kL6mN8o";

const DRIZZLE_MESSAGE =
  'Failed query: insert into "user" ("id", "name", "email") values ($1, $2, $3)\n' +
  `params: ${USER_ID},${NAME},${EMAIL}`;
const PG_DETAIL = `Key (email)=(${EMAIL}) already exists.`;

function leaks(value: unknown): string[] {
  const text = JSON.stringify(value);
  return [EMAIL, NAME, USER_ID, encodeURIComponent(EMAIL)].filter((secret) =>
    text.includes(secret),
  );
}

describe("e-mail addresses", () => {
  it("are replaced in plain text", () => {
    expect(scrubAccountText(`no account for ${EMAIL}, sorry`)).toBe(
      "no account for [email], sorry",
    );
  });

  it("are replaced percent-encoded once and twice", () => {
    const once = encodeURIComponent(EMAIL);
    const twice = encodeURIComponent(once);
    expect(scrubAccountText(`/login?email=${once}`)).toBe(
      "/login?email=[email]",
    );
    expect(scrubAccountText(`callbackURL=%2Fx%3Fe%3D${twice}`)).toBe(
      "callbackURL=%2Fx%3Fe%3D[email]",
    );
  });

  it("are replaced without eating the path in front of them", () => {
    expect(
      scrubAccountText(`callbackURL=%2Fteam%2F${encodeURIComponent(EMAIL)}`),
    ).toBe("callbackURL=%2Fteam%2F[email]");
  });

  it("leave package versions in a stack alone", () => {
    const frame =
      "at file:///app/node_modules/.pnpm/@better-auth+core@1.7.16_x/dist/a.mjs:3:9";
    expect(scrubAccountText(frame)).toBe(frame);
  });
});

describe("database errors", () => {
  it("lose the parameters of a failed query, keeping the SQL", () => {
    expect(scrubAccountText(DRIZZLE_MESSAGE)).toBe(
      'Failed query: insert into "user" ("id", "name", "email") values ($1, $2, $3)\n' +
        "params: [REDACTED]",
    );
  });

  it("lose the parameters in a stack, keeping its frames", () => {
    const stack = `DrizzleQueryError: ${DRIZZLE_MESSAGE}\n    at NodePgPreparedQuery.queryWithCache (file:///app/session.js:41:15)`;
    const scrubbed = scrubAccountText(stack);
    expect(leaks(scrubbed)).toEqual([]);
    expect(scrubbed).toContain(
      "params: [REDACTED]\n    at NodePgPreparedQuery",
    );
  });

  it("lose parameters that span lines", () => {
    const message = `Failed query: update "user" set "name" = $1\nparams: Erika\nMusterfrau,${EMAIL}`;
    expect(scrubAccountText(message)).toBe(
      'Failed query: update "user" set "name" = $1\nparams: [REDACTED]',
    );
  });

  it("lose the values of a unique violation, keeping the columns", () => {
    expect(scrubAccountText(PG_DETAIL)).toBe(
      "Key (email)=([REDACTED]) already exists.",
    );
    expect(
      scrubAccountText(
        `Key (project_id, name)=(p1, ${NAME} (Büro)) already exists.`,
      ),
    ).toBe("Key (project_id, name)=([REDACTED]) already exists.");
  });

  it("lose the values of a foreign key violation", () => {
    expect(
      scrubAccountText(
        `Key (user_id)=(${USER_ID}) is not present in table "user".`,
      ),
    ).toBe('Key (user_id)=([REDACTED]) is not present in table "user".');
  });

  it("lose a whole failing row", () => {
    expect(
      scrubAccountText(
        `Failing row contains (${USER_ID}, ${NAME}, null, ${EMAIL}).`,
      ),
    ).toBe("Failing row contains ([REDACTED]).");
  });

  it("lose a value whose parentheses do not balance", () => {
    expect(
      scrubAccountText(`Key (name)=(${NAME} :-() already exists`),
    ).not.toContain(NAME);
    expect(scrubAccountText(`Key (name)=(${NAME} (`)).toBe(
      "Key (name)=([REDACTED])",
    );
  });

  it("lose the value a type cast rejected", () => {
    expect(
      scrubAccountText(`invalid input syntax for type uuid: "${NAME}"`),
    ).toBe('invalid input syntax for type uuid: "[REDACTED]"');
    expect(
      scrubAccountText(`invalid input value for enum role: "${EMAIL}"`),
    ).toBe('invalid input value for enum role: "[REDACTED]"');
  });
});

describe("user ids in paths", () => {
  it.each([
    [`/admin/users/${USER_ID}`, "/admin/users/[user]"],
    [`/en/admin/users/${USER_ID}`, "/en/admin/users/[user]"],
    [`/api/admin/users/${USER_ID}`, "/api/admin/users/[user]"],
    [`/api/admin/users/${USER_ID}/quota`, "/api/admin/users/[user]/quota"],
    [
      `/api/admin/users/${USER_ID}/deletion/retry?x=1`,
      "/api/admin/users/[user]/deletion/retry?x=1",
    ],
    [
      `https://app.example/en/admin/users/${USER_ID}#top`,
      "https://app.example/en/admin/users/[user]#top",
    ],
    [
      `callbackURL=%2Fadmin%2Fusers%2F${USER_ID}%2Fquota`,
      "callbackURL=%2Fadmin%2Fusers%2F[user]%2Fquota",
    ],
    [
      `/api/user/activity?userId=${USER_ID}`,
      "/api/user/activity?userId=[user]",
    ],
    [
      `/api/auth/admin/get-user?id=${USER_ID}`,
      "/api/auth/admin/get-user?id=[user]",
    ],
  ])("%s", (path, expected) => {
    expect(scrubAccountText(path)).toBe(expected);
  });

  it("leave no user id in the account deletion's job id", () => {
    expect(scrubAccountText(`account-delete-${USER_ID}`)).toBe(
      "account-delete-[user]",
    );
    expect(
      scrubEvent({ tags: { jobId: `account-delete-${USER_ID}` } }),
    ).toEqual({ tags: { jobId: "account-delete-[user]" } });
    expect(scrubAccountText("keyword-metrics-refresh-cmrun456")).toBe(
      "keyword-metrics-refresh-cmrun456",
    );
  });

  it("keep project, job and run ids", () => {
    const path =
      "/api/projects/cmabc123/audit/runs/cmrun456/findings/title-missing";
    expect(scrubAccountText(path)).toBe(path);
    expect(scrubAccountText("/project/cmabc123/settings/members")).toBe(
      "/project/cmabc123/settings/members",
    );
    expect(scrubAccountText("/admin/users")).toBe("/admin/users");
  });
});

describe("error events", () => {
  const event = () => ({
    message: `sign-up failed for ${EMAIL}`,
    transaction: `GET /api/admin/users/${USER_ID}`,
    exception: {
      values: [
        {
          type: "DatabaseError",
          value:
            'duplicate key value violates unique constraint "user_email_unique"',
          mechanism: { type: "chained", source: "cause" },
        },
        {
          type: "DrizzleQueryError",
          value: DRIZZLE_MESSAGE,
          stacktrace: {
            frames: [
              {
                function: "createUser",
                module: "server.services.users",
                filename: "/app/server/services/users.ts",
                vars: {
                  a: {
                    b: { c: { d: { input: { email: EMAIL, name: NAME } } } },
                  },
                  owner: { id: USER_ID, name: NAME },
                  params: [USER_ID, NAME, EMAIL],
                },
              },
            ],
          },
        },
      ],
    },
    request: {
      url: `https://app.example/en/admin/users/${USER_ID}?email=${encodeURIComponent(EMAIL)}`,
      query_string: [
        ["email", EMAIL],
        ["userId", USER_ID],
      ],
      headers: { referer: `https://app.example/admin/users/${USER_ID}` },
      cookies: { session: "abc" },
    },
    tags: { path: `/api/admin/users/${USER_ID}/quota`, userId: USER_ID },
    contexts: {
      extra: { detail: PG_DETAIL, userEmail: EMAIL, displayName: NAME },
      runtime: { name: "node", version: "v22.0.0" },
    },
    extra: { members: [{ id: USER_ID, name: NAME, role: "editor" }] },
    breadcrumbs: [{ category: "console", message: `user ${EMAIL} not found` }],
    user: { id: USER_ID, email: EMAIL, username: NAME, ip_address: "1.2.3.4" },
  });

  it("carry no e-mail address, name or user id anywhere", () => {
    expect(leaks(scrubEvent(event()))).toEqual([]);
  });

  it("drop the user and the cookies", () => {
    const scrubbed = scrubEvent(event()) as Record<string, unknown> & {
      request: Record<string, unknown>;
    };
    expect(scrubbed.user).toBeUndefined();
    expect(scrubbed.request.cookies).toBeUndefined();
  });

  it("keep what a diagnosis needs", () => {
    const scrubbed = scrubEvent(event());
    const [cause, error] = scrubbed.exception.values;
    expect(cause?.type).toBe("DatabaseError");
    expect(cause?.value).toBe(
      'duplicate key value violates unique constraint "user_email_unique"',
    );
    expect(error?.type).toBe("DrizzleQueryError");
    expect(error?.value).toContain(
      'insert into "user" ("id", "name", "email") values ($1, $2, $3)',
    );
    const frame = error?.stacktrace?.frames[0];
    expect(frame?.function).toBe("createUser");
    expect(frame?.module).toBe("server.services.users");
    expect(frame?.filename).toBe("/app/server/services/users.ts");
    expect(scrubbed.contexts.runtime).toEqual({
      name: "node",
      version: "v22.0.0",
    });
    expect(scrubbed.contexts.extra.detail).toBe(
      "Key (email)=([REDACTED]) already exists.",
    );
    expect(scrubbed.extra.members[0]?.role).toBe("editor");
    expect(scrubbed.tags.path).toBe("/api/admin/users/[user]/quota");
  });

  it("leave the caller's event untouched", () => {
    const original = event();
    scrubEvent(original);
    expect(original.user.email).toBe(EMAIL);
    expect(original.exception.values[1]?.value).toBe(DRIZZLE_MESSAGE);
  });

  it("still drop keys, invitation tokens and request bodies", () => {
    const scrubbed = scrubEvent({
      message: `key ${MCP_KEY} for /invite/${INVITE_TOKEN}`,
      request: {
        url: `https://app.example/invite/${INVITE_TOKEN}`,
        data: JSON.stringify({ email: EMAIL }),
      },
      extra: { authorization: "Bearer abc", nested: { apiKey: "secret" } },
    });
    const text = JSON.stringify(scrubbed);
    expect(text).not.toContain(MCP_KEY);
    expect(text).not.toContain(INVITE_TOKEN);
    expect(text).not.toContain("Bearer abc");
    expect(text).not.toContain(EMAIL);
    expect(scrubbed.request).toEqual({
      url: "https://app.example/invite/[token]",
    });
  });

  it("end on a cycle", () => {
    const a: Record<string, unknown> = { email: EMAIL };
    a.self = a;
    expect(() => scrubEvent({ extra: a })).not.toThrow();
  });
});
