import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createTransport = vi.fn();
const sendMail = vi.fn();

vi.mock("mjml", () => ({
  default: vi.fn(async () => ({ html: "<p>ok</p>", errors: [] })),
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport,
  },
}));

describe("sendEmail SMTP transport configuration", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    createTransport.mockReturnValue({ sendMail });
    sendMail.mockResolvedValue(undefined);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("rejects implicit TLS on submission port 587 with a clear error", async () => {
    process.env.NUXT_SMTP_HOST = "smtp.example.com";
    process.env.NUXT_SMTP_PORT = "587";
    process.env.NUXT_SMTP_SECURE = "true";

    const { sendEmail } = await import("../send");

    await expect(
      sendEmail({
        template: "Welcome",
        to: "user@example.com",
        props: { name: "User" },
      }),
    ).rejects.toThrow(/SMTP_SECURE=true.*port 587/i);

    expect(createTransport).not.toHaveBeenCalled();
  });
});
