import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { auth } from "#server/utils/auth";

const ORIGIN = "http://localhost:9999";

const state = vi.hoisted(() => ({
  db: {
    user: [] as Record<string, unknown>[],
    session: [] as Record<string, unknown>[],
    account: [] as Record<string, unknown>[],
    verification: [] as Record<string, unknown>[],
  },
  sendEmail: vi.fn(),
  logCalls: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => state.logCalls,
}));

vi.mock("#server/services/auth/bootstrap", () => ({
  authDatabase: () => memoryAdapter(state.db),
  afterSignUpCommit: async (work: () => Promise<void>) => {
    await work();
  },
  promoteFirstUserToAdmin: async () => {},
  assertUserNotBanned: async () => {},
}));

vi.mock("#server/services/auth/registration", () => ({
  admitRegistration: vi.fn(),
  completeRegistration: vi.fn(),
  isInvitationRequired: vi.fn(async () => false),
  RegistrationRefusedError: class extends Error {},
  releaseAdmission: vi.fn(),
}));

vi.mock("#server/services/auth/credentials", () => ({
  revokeUserMcpCredentials: vi.fn(async () => {}),
}));

vi.mock("#server/emails/send", () => ({
  sendEmail: (...args: unknown[]) => state.sendEmail(...args),
}));

async function requestReset(email: string) {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth/request-password-reset`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({
        email,
        redirectTo: `${ORIGIN}/reset-password`,
      }),
    }),
  );
}

describe("request-password-reset (sendResetPassword)", () => {
  beforeEach(() => {
    for (const rows of Object.values(state.db)) rows.length = 0;
    state.sendEmail.mockReset();
    state.logCalls.error.mockReset();
    state.logCalls.warn.mockReset();
    state.logCalls.info.mockReset();
    state.logCalls.debug.mockReset();
    state.db.user.push({
      id: "user-1",
      name: "Alice",
      email: "alice@example.com",
      emailVerified: true,
      role: "user",
      locale: "de",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  it("responds immediately while SMTP delivery is still hanging and matches unknown-account response", async () => {
    let resolveSend!: () => void;
    const hangingSend = new Promise<void>((resolve) => {
      resolveSend = resolve;
    });
    state.sendEmail.mockReturnValue(hangingSend);

    const unknownResponse = await requestReset("unknown@example.com");
    const unknownBody = await unknownResponse.json();

    const raceOutcome = await Promise.race([
      requestReset("alice@example.com").then(async (res) => ({
        settled: true as const,
        status: res.status,
        body: await res.json(),
      })),
      new Promise<{ settled: false }>((resolve) => {
        setTimeout(() => resolve({ settled: false }), 150);
      }),
    ]);

    try {
      expect(raceOutcome.settled).toBe(true);
      if (raceOutcome.settled) {
        expect(raceOutcome.status).toBe(unknownResponse.status);
        expect(raceOutcome.body).toEqual(unknownBody);
      }
      expect(state.sendEmail).toHaveBeenCalledTimes(1);
    } finally {
      resolveSend();
      await Promise.resolve();
    }
  });

  it("returns the same 200 response when SMTP fails and logs the failure without email address or reset link", async () => {
    const leakedError = Object.assign(
      new Error(
        "550 5.1.1 <alice@example.com> rejected; link was http://localhost:9999/api/auth/reset-password/secret-token-123",
      ),
      {
        code: "EENVELOPE",
        responseCode: 550,
        rejected: ["alice@example.com"],
        envelope: { from: "noreply@example.com", to: ["alice@example.com"] },
      },
    );
    state.sendEmail.mockRejectedValue(leakedError);

    const response = await requestReset("alice@example.com");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      status: true,
      message:
        "If this email exists in our system, check your email for the reset link",
    });

    // Wait for background rejection handler to log.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(state.logCalls.error).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(state.logCalls.error.mock.calls);
    expect(serialized).not.toContain("alice@example.com");
    expect(serialized).not.toContain("reset-password");
    expect(serialized).not.toContain("secret-token-123");
  });
});
