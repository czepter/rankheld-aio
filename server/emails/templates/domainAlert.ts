import type { DomainAlert, WatchedLink } from "~~/shared/types/domain-metrics";

import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, COLORS, heading, notes, paragraph } from "./theme";

export type DomainAlertProps = {
  projectName: string;
  domain: string;
  /** Already formatted for the owner's locale by the caller. */
  date: string;
  link: string;
  alerts: DomainAlert[];
};

const LINKS_NAMED = 5;

export function domainAlertSubject(
  props: DomainAlertProps,
  locale: EmailLocale,
): string {
  return fmt(emailStrings[locale].domainAlert.subject, {
    projectName: props.projectName,
    domain: props.domain,
  });
}

export function domainAlert(
  props: DomainAlertProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale].domainAlert;
  const number = new Intl.NumberFormat(locale === "de" ? "de-DE" : "en-GB");

  const linkList = (links: WatchedLink[]) =>
    links
      .slice(0, LINKS_NAMED)
      .map(
        (link) =>
          `<div style="font-size:13px;color:${COLORS.body}">${esc(link.sourceUrl)}</div>`,
      )
      .join("");

  const rows = props.alerts
    .map((alert) => {
      const line =
        "links" in alert
          ? fmt(t[alert.kind], { count: alert.links.length })
          : fmt(t[alert.kind], {
              from: number.format(alert.from),
              to: number.format(alert.to),
            });
      return `
            <tr>
              <td style="padding:10px 0;border-bottom:1px solid ${COLORS.hairSoft};font-size:14px">${esc(line)}${"links" in alert ? linkList(alert.links) : ""}</td>
            </tr>`;
    })
    .join("");

  return layout({
    locale,
    preview: esc(domainAlertSubject(props, locale)),
    body: `${heading(esc(domainAlertSubject(props, locale)))}
${paragraph(esc(fmt(t.intro, { domain: props.domain, date: props.date })))}
        <mj-text padding-bottom="8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}
          </table>
        </mj-text>
${button(t.cta, props.link)}
${notes([t.note])}`,
  });
}
