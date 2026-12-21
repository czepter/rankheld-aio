import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, heading, linkFallback, notes, paragraph } from "./theme";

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
  const t = emailStrings[locale];
  const days = props.expiresInDays ?? 7;
  const roleLabel =
    props.role === "editor"
      ? t.projectInvitation.roleEditor
      : t.projectInvitation.roleViewer;

  return layout({
    locale,
    preview: fmt(t.projectInvitation.heading, {
      projectName: props.projectName,
    }),
    body: `${heading(
      fmt(t.projectInvitation.heading, { projectName: esc(props.projectName) }),
    )}
${paragraph(
  fmt(t.projectInvitation.intro, {
    inviterName: esc(props.inviterName),
    roleLabel,
    projectName: esc(props.projectName),
  }),
  16,
)}
${button(t.projectInvitation.cta, props.link)}
${notes([fmt(t.projectInvitation.expires, { days }), t.common.ignoreIfNotYou])}
${linkFallback(t.common.linkFallback, props.link)}`,
  });
}
