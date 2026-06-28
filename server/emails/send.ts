// EmailService.
//
// Renders a transactional email via the MJML compiler and ships it via
// Nodemailer SMTP. Templates live in ./templates/*.ts as TypeScript functions
// that return MJML XML; this module compiles each render to email-client-safe
// HTML at send time. Compiled HTML is cached per (template, locale, props
// signature) — in practice we just call mjml() per send since the templates
// are tiny (compile is sub-millisecond).
//
// To swap to a different sender (Resend SDK, etc.) keep the `sendEmail`
// signature and replace the transporter internals.

import mjml2html from "mjml";
import nodemailer, { type Transporter } from "nodemailer";

import { verifyEmail, type VerifyEmailProps } from "./templates/verifyEmail";
import {
  passwordReset,
  type PasswordResetProps,
} from "./templates/passwordReset";
import { welcome, type WelcomeProps } from "./templates/welcome";
import { emailChange, type EmailChangeProps } from "./templates/emailChange";
import {
  gscAuthExpired,
  type GscAuthExpiredProps,
} from "./templates/gscAuthExpired";
import { emailStrings, type EmailLocale } from "./i18n";

type TemplateMap = {
  VerifyEmail: { props: VerifyEmailProps; subjectKey: "verifyEmail" };
  PasswordReset: { props: PasswordResetProps; subjectKey: "passwordReset" };
  Welcome: { props: WelcomeProps; subjectKey: "welcome" };
  EmailChange: { props: EmailChangeProps; subjectKey: "emailChange" };
  GscAuthExpired: {
    props: GscAuthExpiredProps;
    subjectKey: "gscAuthExpired";
  };
};

type TemplateName = keyof TemplateMap;

const renderers: {
  [K in TemplateName]: (
    props: TemplateMap[K]["props"] & { locale?: EmailLocale },
  ) => string;
} = {
  VerifyEmail: verifyEmail,
  PasswordReset: passwordReset,
  Welcome: welcome,
  EmailChange: emailChange,
  GscAuthExpired: gscAuthExpired,
};

const subjectKeys: { [K in TemplateName]: TemplateMap[K]["subjectKey"] } = {
  VerifyEmail: "verifyEmail",
  PasswordReset: "passwordReset",
  Welcome: "welcome",
  EmailChange: "emailChange",
  GscAuthExpired: "gscAuthExpired",
};

let cachedTransporter: Transporter | null = null;

function resolveSmtpConfig() {
  const host =
    process.env.SMTP_HOST ?? process.env.NUXT_SMTP_HOST ?? "localhost";
  const port = Number(
    process.env.SMTP_PORT ?? process.env.NUXT_SMTP_PORT ?? 1025,
  );
  const secure =
    (process.env.SMTP_SECURE ?? process.env.NUXT_SMTP_SECURE) === "true";
  const user = process.env.SMTP_USER ?? process.env.NUXT_SMTP_USER ?? "";
  const pass = process.env.SMTP_PASS ?? process.env.NUXT_SMTP_PASS ?? "";

  if (secure && (port === 587 || port === 25)) {
    throw new Error(
      `Invalid SMTP configuration: SMTP_SECURE=true with port ${port} tries implicit TLS on a plaintext/STARTTLS submission port. Set SMTP_SECURE=false for port ${port}, or use port 465 for implicit TLS.`,
    );
  }

  return {
    host,
    port,
    secure,
    auth: user || pass ? { user, pass } : undefined,
  };
}

function getTransporter(): Transporter {
  if (cachedTransporter) return cachedTransporter;

  const config = resolveSmtpConfig();
  // Log the resolved transport once (no credentials) so misconfigured SMTP is
  // diagnosable from server logs — the #1 cause of "email never arrives".
  console.info(
    `[email] SMTP transport configured host=${config.host} port=${config.port} secure=${config.secure} auth=${config.auth ? "yes" : "no"}`,
  );
  cachedTransporter = nodemailer.createTransport(config);

  return cachedTransporter;
}

async function compileMjml(source: string): Promise<string> {
  // mjml >= 5 is async — the function returns Promise<{ html, errors }>.
  const result = await mjml2html(source, { validationLevel: "soft" });
  if (result?.errors && result.errors.length > 0) {
    // Soft validation surfaces issues without throwing; log so they're
    // discoverable in dev but still ship the rendered HTML.
    console.warn("[email] mjml validation warnings:", result.errors);
  }
  return result?.html ?? "";
}

export async function sendEmail<T extends TemplateName>(args: {
  template: T;
  to: string;
  locale?: EmailLocale;
  props: TemplateMap[T]["props"];
}) {
  const locale: EmailLocale = args.locale ?? "en";
  const render = renderers[args.template];
  const mjmlSource = render({ ...args.props, locale } as never);
  const html = await compileMjml(mjmlSource);

  const subject = emailStrings[locale][subjectKeys[args.template]].subject;
  const from =
    process.env.MAIL_FROM ??
    process.env.NUXT_MAIL_FROM ??
    "App <noreply@example.com>";

  console.info(
    `[email] sending template=${args.template} to=${args.to} from=${from}`,
  );
  try {
    const info = await getTransporter().sendMail({
      from,
      to: args.to,
      subject,
      html,
    });
    console.info(
      `[email] sent template=${args.template} to=${args.to} messageId=${
        info.messageId ?? "n/a"
      } accepted=${JSON.stringify(info.accepted ?? [])} rejected=${JSON.stringify(
        info.rejected ?? [],
      )} response=${info.response ?? "n/a"}`,
    );
  } catch (error) {
    console.error(
      `[email] send failed template=${args.template} to=${args.to}:`,
      error,
    );
    throw error;
  }
}
