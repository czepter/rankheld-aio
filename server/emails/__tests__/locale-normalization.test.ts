import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeEmailLocale } from "../i18n";
import { layout } from "../templates/layout";
import { sendEmail } from "../send";

const mocks = vi.hoisted(() => ({
  sendMail: vi.fn(async () => ({ messageId: "msg-1" })),
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({ sendMail: mocks.sendMail }),
  },
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

describe("email locale normalization and escaping (M-4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes unknown, prototype-key, and injection locale strings to 'en'", () => {
    expect(normalizeEmailLocale("de")).toBe("de");
    expect(normalizeEmailLocale("en")).toBe("en");
    expect(normalizeEmailLocale("fr")).toBe("en");
    expect(normalizeEmailLocale("__proto__")).toBe("en");
    expect(normalizeEmailLocale("constructor")).toBe("en");
    expect(
      normalizeEmailLocale(
        'en"><mj-raw><script>alert(1)</script></mj-raw><x y="',
      ),
    ).toBe("en");
    expect(normalizeEmailLocale(undefined)).toBe("en");
    expect(normalizeEmailLocale(null)).toBe("en");
  });

  it("normalizes and escapes locale in MJML layout()", () => {
    const evil = 'en"><mj-raw><script>alert(1)</script></mj-raw>';
    const mjml = layout({
      locale: evil,
      preview: "Test",
      body: "<mj-text>Hi</mj-text>",
    });

    expect(mjml).toContain('<mjml lang="en">');
    expect(mjml).not.toContain("<script>");
    expect(mjml).not.toContain('en"><mj-raw>');
  });

  it("does not throw or crash in sendEmail when given an unsupported or prototype locale", async () => {
    for (const badLocale of [
      "fr",
      "__proto__",
      "constructor",
      'de" onload="alert(1)',
    ]) {
      await expect(
        sendEmail({
          template: "VerifyEmail",
          to: "user@example.com",
          locale: badLocale as never,
          props: {
            name: "Alice",
            link: "https://rankheld.example.com/verify",
            expiresInHours: 24,
          },
        }),
      ).resolves.toBeUndefined();
    }

    expect(mocks.sendMail).toHaveBeenCalledTimes(4);
    for (const call of mocks.sendMail.mock.calls) {
      const payload = call[0] as { html: string; subject: string };
      expect(payload.subject).toBeTruthy();
      expect(payload.html).not.toContain("onload=");
    }
  });
});
