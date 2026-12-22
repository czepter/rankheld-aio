import { emailStrings, fmt, type EmailLocale } from "../i18n";
import { invitationMail } from "./invitation";

export type ProjectInvitationProps = {
  inviterName: string;
  projectName: string;
  role: "editor" | "viewer";
  link: string;
  expiresInDays?: number;
};

export function projectInvitationSubject(
  props: Pick<ProjectInvitationProps, "projectName">,
  locale: EmailLocale,
): string {
  return fmt(emailStrings[locale].projectInvitation.subject, {
    projectName: props.projectName,
  });
}

export function projectInvitation(
  props: ProjectInvitationProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "de";
  return invitationMail(emailStrings[locale].projectInvitation, {
    ...props,
    locale,
    name: props.projectName,
  });
}
