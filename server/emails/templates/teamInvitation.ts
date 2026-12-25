import { emailStrings, fmt, type EmailLocale } from "../i18n";
import { invitationMail } from "./invitation";

export type TeamInvitationProps = {
  inviterName: string;
  teamName: string;
  role: "editor" | "viewer";
  link: string;
  expiresInDays?: number;
};

export function teamInvitationSubject(
  props: Pick<TeamInvitationProps, "teamName">,
  locale: EmailLocale,
): string {
  return fmt(emailStrings[locale].teamInvitation.subject, {
    teamName: props.teamName,
  });
}

export function teamInvitation(
  props: TeamInvitationProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "de";
  return invitationMail(emailStrings[locale].teamInvitation, {
    ...props,
    locale,
    name: props.teamName,
  });
}
