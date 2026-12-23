import { describe, expect, it } from "vitest";

import {
  teamInvitation,
  teamInvitationSubject,
} from "../templates/teamInvitation";

const props = {
  inviterName: "Christian <b>",
  teamName: "Studio <i>",
  role: "editor" as const,
  link: "https://app.example.com/invite/abc",
};

describe("teamInvitation email template", () => {
  it("renders in German and English with the team, the role and the link", () => {
    const de = teamInvitation(props);
    expect(de).toContain("Einladung ins Team Studio &lt;i&gt;");
    expect(de).toContain("als Bearbeiter");
    expect(de).toContain("7 Tage");
    expect(de).toContain(props.link);
    const en = teamInvitation({ ...props, locale: "en", role: "viewer" });
    expect(en).toContain("Invitation to the team Studio &lt;i&gt;");
    expect(en).toContain("as viewer");
  });

  it("escapes what a person typed", () => {
    const mjml = teamInvitation(props);
    expect(mjml).not.toContain("<i>");
    expect(mjml).not.toContain("Christian <b>");
    expect(mjml).not.toMatch(
      /\{(teamName|projectName|roleLabel|inviterName)\}/,
    );
  });

  it("names the team in the subject", () => {
    expect(teamInvitationSubject(props, "de")).toBe(
      "Einladung ins Team Studio <i>",
    );
  });
});
