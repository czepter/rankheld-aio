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
import {
  gaAuthExpired,
  type GaAuthExpiredProps,
} from "./templates/gaAuthExpired";
import {
  bingAuthExpired,
  type BingAuthExpiredProps,
} from "./templates/bingAuthExpired";
import {
  rankingSummary,
  type RankingSummaryProps,
} from "./templates/rankingSummary";
import { rankingAlert, type RankingAlertProps } from "./templates/rankingAlert";
import {
  auditCritical,
  type AuditCriticalProps,
} from "./templates/auditCritical";
import {
  auditWorsened,
  type AuditWorsenedProps,
} from "./templates/auditWorsened";
import { domainAlert, type DomainAlertProps } from "./templates/domainAlert";
import { spendLimit, type SpendLimitProps } from "./templates/spendLimit";
import { serpCatchUp, type SerpCatchUpProps } from "./templates/serpCatchUp";
import {
  projectInvitation,
  type ProjectInvitationProps,
} from "./templates/projectInvitation";
import {
  teamInvitation,
  type TeamInvitationProps,
} from "./templates/teamInvitation";
import { emailStrings, normalizeEmailLocale, type EmailLocale } from "./i18n";
import { componentLogger } from "#server/infra/logger";

/**
 * `to` and `from` are logged; credentials never are — `auth` is a boolean, not
 * the object. An address is the minimum needed to answer "did the verification
 * mail go out for this user", which is the question these lines exist for, and
 * it is already in the database.
 */
const log = componentLogger("email");

type TemplateMap = {
  VerifyEmail: { props: VerifyEmailProps; subjectKey: "verifyEmail" };
  PasswordReset: { props: PasswordResetProps; subjectKey: "passwordReset" };
  Welcome: { props: WelcomeProps; subjectKey: "welcome" };
  EmailChange: { props: EmailChangeProps; subjectKey: "emailChange" };
  GscAuthExpired: {
    props: GscAuthExpiredProps;
    subjectKey: "gscAuthExpired";
  };
  GaAuthExpired: {
    props: GaAuthExpiredProps;
    subjectKey: "gaAuthExpired";
  };
  BingAuthExpired: {
    props: BingAuthExpiredProps;
    subjectKey: "bingAuthExpired";
  };
  RankingSummary: {
    props: RankingSummaryProps;
    subjectKey: "rankingSummary";
  };
  RankingAlert: {
    props: RankingAlertProps;
    subjectKey: "rankingAlert";
  };
  AuditCritical: {
    props: AuditCriticalProps;
    subjectKey: "auditCritical";
  };
  AuditWorsened: {
    props: AuditWorsenedProps;
    subjectKey: "auditWorsened";
  };
  DomainAlert: {
    props: DomainAlertProps;
    subjectKey: "domainAlert";
  };
  SpendLimit: {
    props: SpendLimitProps;
    subjectKey: "spendLimit";
  };
  SerpCatchUp: {
    props: SerpCatchUpProps;
    subjectKey: "serpCatchUp";
  };
  ProjectInvitation: {
    props: ProjectInvitationProps;
    subjectKey: "projectInvitation";
  };
  TeamInvitation: {
    props: TeamInvitationProps;
    subjectKey: "teamInvitation";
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
  GaAuthExpired: gaAuthExpired,
  BingAuthExpired: bingAuthExpired,
  RankingSummary: rankingSummary,
  RankingAlert: rankingAlert,
  AuditCritical: auditCritical,
  AuditWorsened: auditWorsened,
  DomainAlert: domainAlert,
  SpendLimit: spendLimit,
  SerpCatchUp: serpCatchUp,
  ProjectInvitation: projectInvitation,
  TeamInvitation: teamInvitation,
};

const subjectKeys: { [K in TemplateName]: TemplateMap[K]["subjectKey"] } = {
  VerifyEmail: "verifyEmail",
  PasswordReset: "passwordReset",
  Welcome: "welcome",
  EmailChange: "emailChange",
  GscAuthExpired: "gscAuthExpired",
  GaAuthExpired: "gaAuthExpired",
  BingAuthExpired: "bingAuthExpired",
  RankingSummary: "rankingSummary",
  RankingAlert: "rankingAlert",
  AuditCritical: "auditCritical",
  AuditWorsened: "auditWorsened",
  DomainAlert: "domainAlert",
  SpendLimit: "spendLimit",
  SerpCatchUp: "serpCatchUp",
  ProjectInvitation: "projectInvitation",
  TeamInvitation: "teamInvitation",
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
  log.info(
    {
      host: config.host,
      port: config.port,
      secure: config.secure,
      // Whether credentials exist, never what they are.
      auth: Boolean(config.auth),
    },
    "SMTP transport configured",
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
    log.warn({ errors: result.errors }, "MJML validation warnings");
  }
  return result?.html ?? "";
}

export async function sendEmail<T extends TemplateName>(args: {
  template: T;
  to: string;
  locale?: EmailLocale;
  props: TemplateMap[T]["props"];
  /**
   * Overrides the template's static subject. The transactional emails all say
   * the same thing every time ("Reset your password"); a ranking mail has to
   * carry the week's number or the alert's keyword, or the inbox line is
   * identical every Monday and gets filtered away unread.
   */
  subject?: string;
}) {
  const locale: EmailLocale = normalizeEmailLocale(args.locale);
  const render = renderers[args.template];
  const mjmlSource = render({ ...args.props, locale } as never);
  const html = await compileMjml(mjmlSource);

  const subject =
    args.subject ?? emailStrings[locale][subjectKeys[args.template]].subject;
  const from =
    process.env.MAIL_FROM ??
    process.env.NUXT_MAIL_FROM ??
    "App <noreply@example.com>";

  const redactSensitiveMeta = args.template === "PasswordReset";
  log.debug(
    redactSensitiveMeta
      ? { template: args.template, from }
      : { template: args.template, to: args.to, from },
    "sending email",
  );
  try {
    const info = await getTransporter().sendMail({
      from,
      to: args.to,
      subject,
      html,
    });
    log.info(
      redactSensitiveMeta
        ? { template: args.template, messageId: info.messageId ?? null }
        : {
            template: args.template,
            to: args.to,
            messageId: info.messageId ?? null,
            accepted: info.accepted ?? [],
            rejected: info.rejected ?? [],
            response: info.response ?? null,
          },
      "email sent",
    );
  } catch (error) {
    if (redactSensitiveMeta) {
      const extra = error as { code?: unknown; responseCode?: unknown } | null;
      log.error(
        {
          template: args.template,
          errorName: error instanceof Error ? error.name : typeof error,
          ...(typeof extra?.code === "string" ? { errorCode: extra.code } : {}),
          ...(typeof extra?.responseCode === "number"
            ? { responseCode: extra.responseCode }
            : {}),
        },
        "email send failed",
      );
    } else {
      log.error(
        { err: error, template: args.template, to: args.to },
        "email send failed",
      );
    }
    throw error;
  }
}
