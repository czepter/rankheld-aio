// This test freezes server/api/resend-verification.post.ts's current
// response contract exactly as it behaves today, bugs included. Sub-project
// 5 moves this endpoint's user lookup onto the service layer; this snapshot
// is the gate that move must reproduce byte-for-byte.
//
// `better-auth/api`'s token minter and the outbound email send are mocked
// (real SMTP/token-minting is out of scope for an integration test over the
// user lookup) — but per this sub-project's rules, the minted token value is
// never asserted on, logged, or snapshotted, even though it's a test double
// here rather than a genuine secret-derived value.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
} from "#server/test/endpoint";
import { makeUserForVerification } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(async (_args: unknown) => {}),
  createToken: vi.fn(async () => "opaque-test-token"),
}));

vi.mock("better-auth/api", () => ({
  createEmailVerificationToken: mocks.createToken,
}));

vi.mock("#server/emails/send", () => ({
  sendEmail: mocks.sendEmail,
}));

describeIntegration("POST /api/resend-verification characterization", () => {
  let handler: typeof import("#server/api/resend-verification.post").default;

  beforeAll(async () => {
    handler = (await import("#server/api/resend-verification.post")).default;
  });

  it("matches the committed response contract: sends for a real, unverified account", async () => {
    await withCleanDb(async () => {
      mocks.sendEmail.mockClear();
      mocks.createToken.mockClear();

      const account = await makeUserForVerification({
        id: "resend-verification-user",
        email: "resend-verification-user@example.com",
        name: "Resend Verification User",
        emailVerified: false,
        locale: "de",
      });

      const result = await callEndpoint<{ ok: boolean; sent: boolean }>(
        handler,
        { body: { email: account.email, callbackURL: "/dashboard" } },
      );

      expect(result).toEqual({ ok: true, sent: true });
      expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

      const arg = mocks.sendEmail.mock.calls[0]![0] as {
        template: string;
        to: string;
        locale: string;
        props: { name: string; link: string; expiresInHours: number };
      };
      expect(arg.template).toBe("VerifyEmail");
      expect(arg.to).toBe(account.email);
      expect(arg.locale).toBe("de");
      expect(arg.props.name).toBe("Resend Verification User");
      expect(arg.props.expiresInHours).toBe(24);
      // Structure only — never assert on the literal token value.
      expect(arg.props.link).toContain("/verify-email?token=");
      expect(arg.props.link).toContain("callbackURL=%2Fdashboard");
    });
  });

  it("is enumeration-safe for an unknown email: succeeds without sending", async () => {
    await withCleanDb(async () => {
      mocks.sendEmail.mockClear();

      const result = await callEndpoint<{ ok: boolean; sent: boolean }>(
        handler,
        { body: { email: "nobody@example.com" } },
      );

      expect(result).toEqual({ ok: true, sent: false });
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    });
  });

  it("is enumeration-safe for an already-verified email: succeeds without sending", async () => {
    await withCleanDb(async () => {
      mocks.sendEmail.mockClear();

      const account = await makeUserForVerification({
        id: "resend-verification-verified",
        email: "resend-verification-verified@example.com",
        emailVerified: true,
      });

      const result = await callEndpoint<{ ok: boolean; sent: boolean }>(
        handler,
        { body: { email: account.email } },
      );

      expect(result).toEqual({ ok: true, sent: false });
      expect(mocks.sendEmail).not.toHaveBeenCalled();
    });
  });

  it("rejects a missing email with 400", async () => {
    await withCleanDb(async () => {
      await expect(
        callEndpoint(handler, { body: {} }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("rejects open-redirect callbackURLs and falls back to '/'", async () => {
    await withCleanDb(async () => {
      mocks.sendEmail.mockClear();

      const account = await makeUserForVerification({
        id: "resend-verification-redirect",
        email: "resend-verification-redirect@example.com",
        emailVerified: false,
      });

      for (const evil of ["https://evil.com", "//evil.com", "/\\evil.com"]) {
        mocks.sendEmail.mockClear();
        await callEndpoint(handler, {
          body: { email: account.email, callbackURL: evil },
        });
        const arg = mocks.sendEmail.mock.calls[0]![0] as {
          props: { link: string };
        };
        expect(arg.props.link).toContain("callbackURL=%2F");
        expect(arg.props.link).not.toContain(encodeURIComponent(evil));
      }
    });
  });

  it("surfaces SMTP delivery failures as a 502 instead of hiding them", async () => {
    await withCleanDb(async () => {
      mocks.sendEmail.mockClear();
      mocks.sendEmail.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));

      const account = await makeUserForVerification({
        id: "resend-verification-smtp-fail",
        email: "resend-verification-smtp-fail@example.com",
        emailVerified: false,
      });

      await expect(
        callEndpoint(handler, { body: { email: account.email } }),
      ).rejects.toMatchObject({ statusCode: 502 });
    });
  });
});
