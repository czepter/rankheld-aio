/* An invitation token is a credential: it must not reach the error tracker. */
import { describe, expect, it } from "vitest";

import { scrubEvent } from "#server/infra/sentry";

const TOKEN = "Zk3qp9vL2mN8xR5tY7uW1aB4cD6eF0gH2iJ4kL6mN8o";

describe("error events", () => {
  it("carry no invitation token in a URL, a name or a stack variable", () => {
    const event = scrubEvent({
      transaction: `GET /api/invitations/${TOKEN}`,
      message: `Page not found: /invite/${TOKEN}`,
      request: {
        url: `https://app.example/en/invite/${TOKEN}`,
        query_string: `callbackURL=%2Finvite%2F${TOKEN}`,
        headers: { referer: `https://app.example/invite/${TOKEN}` },
      },
      tags: { path: `/api/invitations/${TOKEN}` },
      exception: {
        values: [
          {
            stacktrace: {
              frames: [{ vars: { a: { b: { path: `/invite/${TOKEN}` } } } }],
            },
          },
        ],
      },
    });

    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });

  it("carry no sign-up body with its invitation", () => {
    const event = scrubEvent({
      request: {
        url: "https://app.example/api/auth/sign-up/email",
        data: { email: "a@example.com", invitationToken: TOKEN },
      },
      extra: { invitationToken: TOKEN },
    });

    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });

  it("carry no request body", () => {
    const original = {
      request: {
        url: "https://app.example/api/invitations/accept",
        data: JSON.stringify({ token: TOKEN }),
      },
    };
    const event = scrubEvent(original);

    expect(event.request).toEqual({
      url: "https://app.example/api/invitations/accept",
    });
    /* A copy was scrubbed, not the caller's object. */
    expect(original.request.data).toContain(TOKEN);
  });
});
