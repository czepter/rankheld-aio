import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";

export type PasswordResetProps = {
  name: string;
  link: string;
  expiresInHours?: number;
};

export function passwordReset(
  props: PasswordResetProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];
  const hours = props.expiresInHours ?? 1;

  return layout({
    locale,
    preview: t.passwordReset.heading,
    body: `
        <mj-text font-size="22px" font-weight="600" padding-bottom="16px">
          ${t.passwordReset.heading}
        </mj-text>
        <mj-text font-size="15px" padding-bottom="8px">
          ${fmt(t.common.hi, { name: esc(props.name) })},
        </mj-text>
        <mj-text font-size="15px" padding-bottom="24px">
          ${t.passwordReset.intro}
        </mj-text>
        <mj-button
          href="${esc(props.link)}"
          background-color="#0f172a"
          color="#ffffff"
          border-radius="8px"
          font-weight="500"
          inner-padding="12px 24px"
        >
          ${t.passwordReset.cta}
        </mj-button>
        <mj-text font-size="13px" color="#64748b" padding-top="16px" padding-bottom="4px">
          ${fmt(t.passwordReset.expires, { hours })}
        </mj-text>
        <mj-text font-size="13px" color="#64748b">
          ${t.common.ignoreIfNotYou}
        </mj-text>
    `,
  });
}
