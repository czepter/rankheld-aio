import mjml2html from "mjml";
import { describe, expect, it } from "vitest";

import { emailChange } from "../templates/emailChange";
import { gscAuthExpired } from "../templates/gscAuthExpired";
import { passwordReset } from "../templates/passwordReset";
import { verifyEmail } from "../templates/verifyEmail";
import { welcome } from "../templates/welcome";

const evil = '<a href="https://evil.example">x</a></mj-text>';
const link = "https://aio.example/verify?token=a&next=b";

async function compile(source: string) {
  return (await mjml2html(source, { validationLevel: "soft" })).html;
}

function expectEscaped(html: string) {
  expect(html).toContain("&lt;a href=");
  expect(html).not.toContain('<a href="https://evil.example"');
  expect(html).toContain("token=a&amp;next=b");
}

describe("transactional email escaping", () => {
  it("escapes the display name in verifyEmail", async () => {
    expectEscaped(await compile(verifyEmail({ name: evil, link })));
  });

  it("escapes the display name in passwordReset", async () => {
    expectEscaped(await compile(passwordReset({ name: evil, link })));
  });

  it("escapes emailChange, welcome and gscAuthExpired values", async () => {
    const htmls = await Promise.all([
      compile(
        emailChange({ name: evil, oldEmail: evil, newEmail: evil, link }),
      ),
      compile(welcome({ name: evil, link })),
      compile(
        gscAuthExpired({
          name: evil,
          projectName: evil,
          propertyUrl: evil,
          googleAccountEmail: evil,
          link,
        }),
      ),
    ]);
    for (const html of htmls) {
      expect(html).toContain("&lt;a href=");
      expect(html).not.toContain('<a href="https://evil.example"');
    }
  });

  it("escapes a link that tries to break out of the href attribute", async () => {
    const html = await compile(
      verifyEmail({ name: "x", link: 'https://a.example/"><b>' }),
    );
    expect(html).not.toContain("<b>");
  });
});
