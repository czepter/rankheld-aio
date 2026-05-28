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

import {
  verifyEmail,
  type VerifyEmailProps,
} from "./templates/verifyEmail";
import {
  passwordReset,
  type PasswordResetProps,
} from "./templates/passwordReset";
import { welcome, type WelcomeProps } from "./templates/welcome";
import {
  emailChange,
  type EmailChangeProps,
} from "./templates/emailChange";
import { emailStrings, type EmailLocale } from "./i18n";

type TemplateMap = {
  VerifyEmail: { props: VerifyEmailProps; subjectKey: "verifyEmail" };
  PasswordReset: { props: PasswordResetProps; subjectKey: "passwordReset" };
  Welcome: { props: WelcomeProps; subjectKey: "welcome" };
  EmailChange: { props: EmailChangeProps; subjectKey: "emailChange" };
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
};

const subjectKeys: { [K in TemplateName]: TemplateMap[K]["subjectKey"] } = {
  VerifyEmail: "verifyEmail",
  PasswordReset: "passwordReset",
  Welcome: "welcome",
  EmailChange: "emailChange",
};

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (cachedTransporter) return cachedTransporter;

  cachedTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST ?? "localhost",
    port: Number(process.env.SMTP_PORT ?? 1025),
    secure: process.env.SMTP_SECURE === "true",
    auth:
      process.env.SMTP_USER || process.env.SMTP_PASS
        ? {
            user: process.env.SMTP_USER ?? "",
            pass: process.env.SMTP_PASS ?? "",
          }
        : undefined,
  });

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
  const from = process.env.MAIL_FROM ?? "App <noreply@example.com>";

  await getTransporter().sendMail({
    from,
    to: args.to,
    subject,
    html,
  });
}
