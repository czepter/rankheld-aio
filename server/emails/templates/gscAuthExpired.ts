import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";

export type GscAuthExpiredProps = {
  name: string;
  projectName: string;
  propertyUrl: string;
  googleAccountEmail: string;
  link: string;
};

export function gscAuthExpired(
  props: GscAuthExpiredProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];

  return layout({
    locale,
    preview: t.gscAuthExpired.heading,
    body: `
        <mj-text font-size="22px" font-weight="600" padding-bottom="16px">
          ${t.gscAuthExpired.heading}
        </mj-text>
        <mj-text font-size="15px" padding-bottom="8px">
          ${fmt(t.common.hi, { name: esc(props.name) })},
        </mj-text>
        <mj-text font-size="15px" padding-bottom="18px">
          ${fmt(t.gscAuthExpired.intro, { projectName: esc(props.projectName) })}
        </mj-text>
        <mj-text font-size="14px" color="#334155" padding-bottom="4px">
          ${fmt(t.gscAuthExpired.project, { projectName: esc(props.projectName) })}
        </mj-text>
        <mj-text font-size="14px" color="#334155" padding-bottom="4px">
          ${fmt(t.gscAuthExpired.property, { propertyUrl: esc(props.propertyUrl) })}
        </mj-text>
        <mj-text font-size="14px" color="#334155" padding-bottom="24px">
          ${fmt(t.gscAuthExpired.googleAccount, {
            googleAccountEmail: esc(props.googleAccountEmail),
          })}
        </mj-text>
        <mj-button
          href="${esc(props.link)}"
          background-color="#0f172a"
          color="#ffffff"
          border-radius="8px"
          font-weight="500"
          inner-padding="12px 24px"
        >
          ${t.gscAuthExpired.cta}
        </mj-button>
        <mj-text font-size="13px" color="#64748b" padding-top="16px">
          ${t.gscAuthExpired.note}
        </mj-text>
    `,
  });
}
