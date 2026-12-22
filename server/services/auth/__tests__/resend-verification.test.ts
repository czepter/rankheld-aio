/* The invitation page asks for the verification mail with its own path as the
   way back, and that path holds the token. */
import { describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));
const sendEmail = vi.hoisted(() => vi.fn(async (_args: unknown) => {}));

vi.mock("#server/infra/logger", () => ({ componentLogger: () => log }));
vi.mock("better-auth/api", () => ({
  createEmailVerificationToken: async () => "verification-token",
}));
vi.mock("#server/emails/send", () => ({ sendEmail }));
vi.mock("#server/repositories/user.repo", () => ({
  findByEmailForVerification: async () => ({
    email: "guest@example.com",
    name: "Guest",
    locale: "de",
    emailVerified: false,
  }),
}));

describe("resendVerification", () => {
  it("keeps the invitation token out of the log", async () => {
    const { resendVerification } = await import("../resend-verification");

    await resendVerification(
      {
        email: "guest@example.com",
        callbackURL: "/invite/secret-invitation-token",
      },
      "https://app.example",
      "test-secret-with-at-least-32-characters",
    );

    /* The mail still leads back to the invitation. */
    expect(JSON.stringify(sendEmail.mock.calls)).toContain(
      "%2Finvite%2Fsecret-invitation-token",
    );
    expect(JSON.stringify(log.debug.mock.calls)).toContain("/invite/[token]");
    expect(
      JSON.stringify([log.debug.mock.calls, log.info.mock.calls]),
    ).not.toContain("secret-invitation-token");
  });
});
