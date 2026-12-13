import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, COLORS, heading, notes, paragraph } from "./theme";

export type AuditWorsenedProps = {
  projectName: string;
  /** Already formatted for the owner's locale by the caller. */
  runDate: string;
  /** Checks that got worse on at least one page, listed or not. */
  total: number;
  /** The run's problems. */
  link: string;
  checks: {
    title: string;
    critical: boolean;
    /** Pages on which this check got worse. */
    count: number;
    link: string;
  }[];
};

const headline = (props: AuditWorsenedProps, locale: EmailLocale) => {
  const t = emailStrings[locale].auditWorsened;
  return props.total === 1
    ? t.headlineOne
    : fmt(t.headlineMany, { count: props.total });
};

export function auditWorsenedSubject(
  props: AuditWorsenedProps,
  locale: EmailLocale,
): string {
  return fmt(emailStrings[locale].auditWorsened.subject, {
    projectName: props.projectName,
    headline: headline(props, locale),
  });
}

export function auditWorsened(
  props: AuditWorsenedProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale].auditWorsened;

  const rows = props.checks
    .map(
      (check) => `
            <tr>
              <td style="padding:10px 0;border-bottom:1px solid ${COLORS.hairSoft};font-size:14px"><a href="${esc(check.link)}" style="color:${COLORS.link}">${esc(check.title)}</a></td>
              <td style="padding:10px 0 10px 12px;border-bottom:1px solid ${COLORS.hairSoft};font-size:13px;white-space:nowrap;color:${COLORS.body}">${esc(check.critical ? t.critical : t.warning)}</td>
              <td align="right" style="padding:10px 0 10px 12px;border-bottom:1px solid ${COLORS.hairSoft};font-size:13px;white-space:nowrap;color:${COLORS.body}">${esc(check.count === 1 ? t.pagesOne : fmt(t.pagesMany, { count: check.count }))}</td>
            </tr>`,
    )
    .join("");

  return layout({
    locale,
    preview: esc(auditWorsenedSubject(props, locale)),
    body: `${heading(esc(headline(props, locale)))}
${paragraph(esc(fmt(t.intro, { projectName: props.projectName, date: props.runDate })))}
        <mj-text padding-bottom="8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}
          </table>
        </mj-text>
${button(t.cta, props.link)}
${notes([t.note])}`,
  });
}
