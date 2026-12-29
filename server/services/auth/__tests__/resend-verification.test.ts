import { beforeEach, describe, expect, it, vi } from "vitest";

import { resendVerification } from "../resend-verification";

const mocks = vi.hoisted(() => ({
  findByEmailForVerification: vi.fn(),
  createEmailVerificationToken: vi.fn(async () => "opaque-token"),
  sendEmail: vi.fn(async () => {}),
}));

vi.mock("#server/repositories/user.repo", () => ({
  findByEmailForVerification: mocks.findByEmailForVerification,
}));
vi.mock("better-auth/api", () => ({
  createEmailVerificationToken: mocks.createEmailVerificationToken,
}));
vi.mock("#server/emails/send", () => ({
  sendEmail: mocks.sendEmail,
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("resendVerification anti-enumeration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the exact same payload without disclosing account existence or verification state", async () => {
    mocks.findByEmailForVerification
      .mockResolvedValueOnce({
        email: "unverified@example.com",
        name: "Unverified",
        emailVerified: false,
        locale: "de",
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        email: "verified@example.com",
        name: "Verified",
        emailVerified: true,
        locale: "de",
      });

    const unverifiedRes = await resendVerification(
      { email: "unverified@example.com" },
      "https://rankheld.example.com",
      "secret",
    );
    const unknownRes = await resendVerification(
      { email: "nobody@example.com" },
      "https://rankheld.example.com",
      "secret",
    );
    const verifiedRes = await resendVerification(
      { email: "verified@example.com" },
      "https://rankheld.example.com",
      "secret",
    );

    expect(unverifiedRes).toEqual({ ok: true });
    expect(unknownRes).toEqual({ ok: true });
    expect(verifiedRes).toEqual({ ok: true });
    expect("sent" in unverifiedRes).toBe(false);
    expect("sent" in unknownRes).toBe(false);
    expect("sent" in verifiedRes).toBe(false);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("equalizes token-minting work and response timing across existing and non-existing accounts", async () => {
    const sleepCalls: number[] = [];
    const sleep = vi.fn(async (ms: number) => {
      sleepCalls.push(ms);
    });
    let fakeNow = 1000;
    const now = () => {
      fakeNow += 5;
      return fakeNow;
    };

    mocks.findByEmailForVerification
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        email: "verified@example.com",
        name: "Verified",
        emailVerified: true,
        locale: "en",
      })
      .mockResolvedValueOnce({
        email: "unverified@example.com",
        name: "Unverified",
        emailVerified: false,
        locale: "en",
      });

    const options = { minResponseMs: 250, sleep, now };

    await resendVerification(
      { email: "nobody@example.com" },
      "https://rankheld.example.com",
      "secret",
      options,
    );
    await resendVerification(
      { email: "verified@example.com" },
      "https://rankheld.example.com",
      "secret",
      options,
    );
    await resendVerification(
      { email: "unverified@example.com" },
      "https://rankheld.example.com",
      "secret",
      options,
    );

    // Every branch mints a verification token (discarded when not sent) so CPU
    // work matches, and every branch pads up to the same minimum duration.
    expect(mocks.createEmailVerificationToken).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(3);
    for (const ms of sleepCalls) {
      expect(ms).toBeGreaterThanOrEqual(240);
    }
  });

  it("does not expose SMTP failures as 502 or delay the response behind slow SMTP", async () => {
    mocks.findByEmailForVerification.mockResolvedValueOnce({
      email: "unverified@example.com",
      name: "Unverified",
      emailVerified: false,
      locale: "de",
    });

    // Simulate slow SMTP that eventually fails after the HTTP response.
    let rejectSmtp!: (err: Error) => void;
    mocks.sendEmail.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSmtp = reject;
        }),
    );

    const res = await resendVerification(
      { email: "unverified@example.com" },
      "https://rankheld.example.com",
      "secret",
      { minResponseMs: 0 },
    );

    // Must resolve immediately without waiting for SMTP and without throwing 502.
    expect(res).toEqual({ ok: true });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    // Rejecting SMTP after response must be caught internally (no unhandledRejection).
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      rejectSmtp(new Error("connect ECONNREFUSED"));
      await new Promise((r) => setTimeout(r, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
