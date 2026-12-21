import { describe, expect, it } from "vitest";

import {
  projectInvitation,
  projectInvitationSubject,
} from "../templates/projectInvitation";

const props = {
  inviterName: "Christian <b>",
  projectName: "50mm freunde",
  role: "editor" as const,
  link: "https://app.example.com/invite/abc",
};

describe("projectInvitation email template", () => {
  it("renders in German with the role, the project and the link", () => {
    const mjml = projectInvitation({ locale: "de", ...props });
    expect(mjml).toContain("Einladung zu 50mm freunde");
    expect(mjml).toContain("als Bearbeiter");
    expect(mjml).toContain("Einladung ansehen");
    expect(mjml).toContain("7 Tage");
    expect(mjml).toContain(props.link);
  });

  it("renders in English", () => {
    const mjml = projectInvitation({
      locale: "en",
      ...props,
      role: "viewer",
    });
    expect(mjml).toContain("Invitation to 50mm freunde");
    expect(mjml).toContain("as viewer");
    expect(mjml).toContain("View the invitation");
  });

  it("is German unless a language is named", () => {
    expect(projectInvitation(props)).toContain("Einladung ansehen");
  });

  it("escapes what a person typed", () => {
    const mjml = projectInvitation({ locale: "de", ...props });
    expect(mjml).toContain("Christian &lt;b&gt;");
    expect(mjml).not.toContain("Christian <b>");
  });

  it("names the project in the subject, in both languages", () => {
    expect(projectInvitationSubject(props, "de")).toBe(
      "Einladung zum Projekt 50mm freunde",
    );
    expect(projectInvitationSubject(props, "en")).toBe(
      "Invitation to the project 50mm freunde",
    );
  });
});
