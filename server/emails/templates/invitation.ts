/* The body of an invitation mail, to a property or to a team. */
import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, heading, linkFallback, notes, paragraph } from "./theme";

type InvitationStrings = {
  heading: string;
  intro: string;
  roleEditor: string;
  roleViewer: string;
  cta: string;
  expires: string;
};

export function invitationMail(
  strings: InvitationStrings,
  props: {
    locale: EmailLocale;
    inviterName: string;
    /** The property or the team, as `{projectName}` or `{teamName}`. */
    name: string;
    role: "editor" | "viewer";
    link: string;
    expiresInDays?: number;
  },
): string {
  const t = emailStrings[props.locale];
  const days = props.expiresInDays ?? 7;
  const roleLabel =
    props.role === "editor" ? strings.roleEditor : strings.roleViewer;
  const named = (name: string) => ({ projectName: name, teamName: name });

  return layout({
    locale: props.locale,
    preview: fmt(strings.heading, named(props.name)),
    body: `${heading(fmt(strings.heading, named(esc(props.name))))}
${paragraph(
  fmt(strings.intro, {
    inviterName: esc(props.inviterName),
    roleLabel,
    ...named(esc(props.name)),
  }),
  16,
)}
${button(strings.cta, props.link)}
${notes([fmt(strings.expires, { days }), t.common.ignoreIfNotYou])}
${linkFallback(t.common.linkFallback, props.link)}`,
  });
}
