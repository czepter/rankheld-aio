import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { auth } from "#server/utils/auth";
import { signInAccountBucketKey } from "#server/utils/sign-in-rate-limit";

const ORIGIN = "http://localhost:9999";

// In-memory fake for RateLimiter that faithfully mimics Redis atomic fixed-window
// semantics (single-threaded synchronous increment/expiry) and can be toggled to
// simulate Redis outages.
const fakeRedis = vi.hoisted(() => {
  type Entry = { count: number; expiresAt: number };
  const store = new Map<string, Entry>();
  let nowSeconds = 1_800_000_000;
  let down = false;
  const observedKeys: string[] = [];

  const limiter = {
    isReady: () => !down,
    consumeFixedWindow: async (
      bucketKey: string,
      limit: number,
      windowSeconds: number,
    ) => {
      if (down) throw new Error("Redis connection closed");
      observedKeys.push(bucketKey);
      const existing = store.get(bucketKey);
      if (existing && existing.expiresAt <= nowSeconds) {
        store.delete(bucketKey);
      }
      const current = store.get(bucketKey);
      if (current && current.count >= limit) {
        return {
          allowed: false,
          remaining: 0,
          retryAfter: Math.max(1, current.expiresAt - nowSeconds),
        };
      }
      if (!current) {
        store.set(bucketKey, {
          count: 1,
          expiresAt: nowSeconds + windowSeconds,
        });
        return {
          allowed: true,
          remaining: limit - 1,
          retryAfter: windowSeconds,
        };
      }
      current.count += 1;
      return {
        allowed: true,
        remaining: Math.max(0, limit - current.count),
        retryAfter: Math.max(1, current.expiresAt - nowSeconds),
      };
    },
    releaseFixedWindow: async (bucketKey: string) => {
      if (down) throw new Error("Redis connection closed");
      const current = store.get(bucketKey);
      if (!current) return;
      if (current.count <= 1) {
        store.delete(bucketKey);
      } else {
        current.count -= 1;
      }
    },
    reset: async (bucketKey: string) => {
      if (down) throw new Error("Redis connection closed");
      store.delete(bucketKey);
    },
  };

  return {
    store,
    observedKeys,
    limiter,
    getNow: () => nowSeconds,
    advanceSeconds: (delta: number) => {
      nowSeconds += delta;
    },
    setDown: (value: boolean) => {
      down = value;
    },
    clear: () => {
      store.clear();
      observedKeys.length = 0;
      nowSeconds = 1_800_000_000;
      down = false;
    },
  };
});

const state = vi.hoisted(() => ({
  db: {
    user: [] as Record<string, unknown>[],
    session: [] as Record<string, unknown>[],
    account: [] as Record<string, unknown>[],
    verification: [] as Record<string, unknown>[],
  },
  logCalls: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
  lastResetToken: null as string | null,
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => state.logCalls,
}));

vi.mock("#server/utils/rate-limiter", () => ({
  getRateLimiter: async () => {
    if (!fakeRedis.limiter.isReady()) {
      throw new Error("Redis is not ready");
    }
    return fakeRedis.limiter;
  },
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
  admitRegistration: vi.fn(async () => ({ kind: "open" })),
  completeRegistration: vi.fn(),
  isInvitationRequired: vi.fn(async () => false),
  RegistrationRefusedError: class extends Error {},
  releaseAdmission: vi.fn(),
}));

vi.mock("#server/services/auth/credentials", () => ({
  revokeUserMcpCredentials: vi.fn(async () => {}),
}));

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async (args: { props?: { link?: string } }) => {
    const link = args.props?.link ?? "";
    const match = link.match(/\/reset-password\/([^?]+)/);
    if (match) state.lastResetToken = match[1]!;
  }),
}));

async function signUpUser(email: string, password: string) {
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
      },
      body: JSON.stringify({
        name: "Test User",
        email,
        password,
      }),
    }),
  );
  expect(res.status).toBe(200);
  const row = state.db.user.find((u) => u.email === email.toLowerCase());
  if (row) row.emailVerified = true;
}

async function signIn(email: string, password: string, ip = "198.51.100.1") {
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({ email, password }),
    }),
  );
  const body = await res.json().catch(() => null);
  return {
    status: res.status,
    headers: res.headers,
    body,
  };
}

describe("per-account login rate limit (/sign-in/email)", () => {
  beforeEach(async () => {
    for (const rows of Object.values(state.db)) rows.length = 0;
    fakeRedis.clear();
    state.lastResetToken = null;
    state.logCalls.error.mockReset();
    state.logCalls.warn.mockReset();
    await signUpUser("alice@example.com", "correct-password-123");
  });

  it("returns 429 after 10 failed attempts across different IPs and hashes the normalized email key", async () => {
    const variants = [
      "alice@example.com",
      "ALICE@EXAMPLE.COM",
      "Alice@Example.Com",
    ];
    expect(signInAccountBucketKey("  Alice@Example.Com  ")).toBe(
      signInAccountBucketKey("alice@example.com"),
    );
    for (let i = 0; i < 10; i++) {
      const res = await signIn(
        variants[i % variants.length]!,
        `wrong-${i}`,
        `198.51.100.${i + 1}`,
      );
      expect(res.status).toBe(401);
    }

    const blocked = await signIn(
      "alice@example.com",
      "correct-password-123",
      "198.51.100.99",
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);

    // Key in Redis must be a hash of the normalized address, never raw email.
    expect(fakeRedis.observedKeys.length).toBeGreaterThan(0);
    for (const key of fakeRedis.observedKeys) {
      expect(key).not.toContain("alice");
      expect(key).not.toContain("example.com");
      expect(key).toMatch(/^sign-in:email:[0-9a-f]{64}$/);
    }
    expect(new Set(fakeRedis.observedKeys).size).toBe(1);

    // Retrying during the window does not create a permanent lockout; after 15 min it works again.
    fakeRedis.advanceSeconds(15 * 60);
    const afterWindow = await signIn(
      "alice@example.com",
      "correct-password-123",
      "198.51.100.100",
    );
    expect(afterWindow.status).toBe(200);
  });

  it("counts only failed attempts and clears the counter on successful sign-in", async () => {
    // 12 successful logins in a row must never trigger 429.
    for (let i = 0; i < 12; i++) {
      const ok = await signIn(
        "alice@example.com",
        "correct-password-123",
        `203.0.113.${i + 1}`,
      );
      expect(ok.status).toBe(200);
    }

    // 9 failures followed by 1 success must clear the counter.
    for (let i = 0; i < 9; i++) {
      expect(
        (await signIn("alice@example.com", "wrong", `203.0.113.${i + 20}`))
          .status,
      ).toBe(401);
    }
    expect(
      (
        await signIn(
          "alice@example.com",
          "correct-password-123",
          "203.0.113.50",
        )
      ).status,
    ).toBe(200);

    // Another 9 failures are allowed again after the counter was cleared.
    for (let i = 0; i < 9; i++) {
      expect(
        (await signIn("alice@example.com", "wrong", `203.0.113.${i + 60}`))
          .status,
      ).toBe(401);
    }
  });

  it("prevents parallel wrong-password attempts from bypassing the 10-attempt limit", async () => {
    const attempts = Array.from({ length: 16 }, (_, idx) =>
      signIn("alice@example.com", `wrong-${idx}`, `198.51.100.${idx + 1}`),
    );
    const results = await Promise.all(attempts);
    const unauthorized = results.filter((r) => r.status === 401);
    const rateLimited = results.filter((r) => r.status === 429);

    expect(unauthorized.length).toBe(10);
    expect(rateLimited.length).toBe(6);
  });

  it("behaves identically for unknown email addresses", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await signIn(
        i % 2 === 0 ? "nobody@example.com" : "NOBODY@EXAMPLE.COM",
        `wrong-${i}`,
        `198.51.100.${i + 1}`,
      );
      expect(res.status).toBe(401);
    }

    const blockedUnknown = await signIn(
      "nobody@example.com",
      "any-password",
      "198.51.100.55",
    );
    expect(blockedUnknown.status).toBe(429);
  });

  it("clears the per-account counter after a password reset", async () => {
    for (let i = 0; i < 10; i++) {
      expect(
        (await signIn("alice@example.com", "wrong", `198.51.100.${i + 1}`))
          .status,
      ).toBe(401);
    }
    expect(
      (await signIn("alice@example.com", "correct-password-123")).status,
    ).toBe(429);

    // Request password reset and execute it.
    const reqRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/request-password-reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          email: "alice@example.com",
          redirectTo: `${ORIGIN}/reset-password`,
        }),
      }),
    );
    expect(reqRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.lastResetToken).toBeTruthy();

    const resetRes = await auth.handler(
      new Request(`${ORIGIN}/api/auth/reset-password`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          token: state.lastResetToken,
          newPassword: "brand-new-password-456",
        }),
      }),
    );
    expect(resetRes.status).toBe(200);

    // Immediately able to sign in with the new password without waiting 15 minutes.
    const afterReset = await signIn(
      "alice@example.com",
      "brand-new-password-456",
      "198.51.100.200",
    );
    expect(afterReset.status).toBe(200);
  });

  it("allows sign-in to keep working when Redis is unreachable", async () => {
    fakeRedis.setDown(true);

    const wrong = await signIn("alice@example.com", "wrong-password");
    expect(wrong.status).toBe(401);

    const right = await signIn("alice@example.com", "correct-password-123");
    expect(right.status).toBe(200);

    expect(state.logCalls.warn).toHaveBeenCalled();
    const serialized = JSON.stringify(state.logCalls.warn.mock.calls);
    expect(serialized).not.toContain("alice@example.com");
  });
});
