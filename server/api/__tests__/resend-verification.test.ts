import { beforeEach, describe, expect, it, vi } from "vitest";

// Module-level consts in the handler capture these at import time.
process.env.BETTER_AUTH_URL = "https://app.example.com";
process.env.BETTER_AUTH_SECRET = "test-secret";

type Row = {
  name: string;
  email: string;
  emailVerified: boolean;
  locale: "de" | "en" | null;
};

const mocks = vi.hoisted(() => ({
  rows: [] as Row[],
  sendEmail: vi.fn(async () => {}),
  createToken: vi.fn(async () => "test-token"),
}));

vi.mock("better-auth/api", () => ({
  createEmailVerificationToken: mocks.createToken,
}));

vi.mock("#server/emails/send", () => ({
  sendEmail: mocks.sendEmail,
}));

vi.mock("#server/db", () => {
  const chain = {
    select: vi.fn(() => chain),
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    limit: vi.fn(async () => mocks.rows),
  };
  return { db: chain };
});

vi.mock("h3", () => ({
  defineEventHandler: (handler: unknown) => handler,
  readBody: async (event: { _body?: unknown }) => event._body ?? {},
  createError: (input: {
    statusCode: number;
    statusMessage?: string;
    message?: string;
  }) => {
    const error = new Error(
      input.message ?? input.statusMessage ?? "error",
    ) as Error & { statusCode: number; statusMessage?: string };
    error.statusCode = input.statusCode;
    error.statusMessage = input.statusMessage;
    return error;
  },
}));

const event = (body: unknown) => ({ _body: body }) as never;

async function loadHandler() {
  const mod = await import("../resend-verification.post");
  return mod.default as (
    event: never,
  ) => Promise<{ ok: boolean; sent: boolean }>;
}

const unverified: Row = {
  name: "Test User",
  email: "user@example.com",
  emailVerified: false,
  locale: "de",
};

describe("POST /api/resend-verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows = [];
    mocks.createToken.mockResolvedValue("test-token");
    mocks.sendEmail.mockResolvedValue(undefined);
  });

  it("rejects a missing email with 400", async () => {
    const handler = await loadHandler();
    await expect(handler(event({}))).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("is enumeration-safe for unknown emails: succeeds without sending", async () => {
    mocks.rows = [];
    const handler = await loadHandler();
    await expect(
      handler(event({ email: "nobody@example.com" })),
    ).resolves.toEqual({ ok: true, sent: false });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("is enumeration-safe for already-verified emails: succeeds without sending", async () => {
    mocks.rows = [{ ...unverified, emailVerified: true }];
    const handler = await loadHandler();
    await expect(
      handler(event({ email: unverified.email })),
    ).resolves.toEqual({ ok: true, sent: false });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("sends a real email for an unverified account and reports success", async () => {
    mocks.rows = [unverified];
    const handler = await loadHandler();

    await expect(
      handler(event({ email: unverified.email, callbackURL: "/dashboard" })),
    ).resolves.toEqual({ ok: true, sent: true });

    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    const arg = mocks.sendEmail.mock.calls[0][0] as {
      template: string;
      to: string;
      locale: string;
      props: { name: string; link: string; expiresInHours: number };
    };
    expect(arg.template).toBe("VerifyEmail");
    expect(arg.to).toBe(unverified.email);
    expect(arg.locale).toBe("de");
    expect(arg.props.expiresInHours).toBe(24);
    expect(arg.props.link).toBe(
      "https://app.example.com/verify-email?token=test-token&callbackURL=%2Fdashboard",
    );
  });

  it("rejects open-redirect callbackURLs and falls back to '/'", async () => {
    const handler = await loadHandler();
    for (const evil of ["https://evil.com", "//evil.com", "/\\evil.com"]) {
      mocks.rows = [unverified];
      mocks.sendEmail.mockClear();
      await handler(event({ email: unverified.email, callbackURL: evil }));
      const arg = mocks.sendEmail.mock.calls[0][0] as {
        props: { link: string };
      };
      expect(arg.props.link).toBe(
        "https://app.example.com/verify-email?token=test-token&callbackURL=%2F",
      );
    }
  });

  it("surfaces SMTP delivery failures as a 502 instead of hiding them", async () => {
    mocks.rows = [unverified];
    mocks.sendEmail.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    const handler = await loadHandler();

    await expect(
      handler(event({ email: unverified.email })),
    ).rejects.toMatchObject({ statusCode: 502 });
  });
});
