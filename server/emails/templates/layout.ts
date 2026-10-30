// Shared MJML envelope for every transactional email.
//
// MJML compiles to email-client-safe HTML (tables, inlined styles, Outlook
// VML where needed). The boilerplate uses one section/column per email so
// the templates only need to fill `body` with `<mj-text>` / `<mj-button>`.
//
// Width capped at 520px by mj-section's default; backgrounds chosen to read
// well in both light and dark email clients.

import { esc } from "../i18n";

export type LayoutArgs = {
  locale: string;
  preview: string;
  body: string;
  /**
   * Draws the brand rule across the top of the card. Its own section because
   * the body section carries 32px of padding, which would inset the rule and
   * turn a full-bleed edge into a floating yellow line. Opt-in so the five
   * transactional templates that predate it render byte-identical.
   */
  accent?: boolean;
};

export function layout({ locale, preview, body, accent }: LayoutArgs): string {
  return `<mjml lang="${locale}">
  <mj-head>
    <mj-title>${esc(preview)}</mj-title>
    <mj-preview>${esc(preview)}</mj-preview>
    <mj-attributes>
      <mj-all font-family="Inter, Arial, sans-serif" color="#0f172a" />
      <mj-text line-height="1.5" />
    </mj-attributes>
  </mj-head>
  <mj-body background-color="#f6f7fb" width="520px">${
    accent
      ? `
    <mj-section background-color="#c6cc00" border-radius="12px 12px 0 0" padding="0">
      <mj-column>
        <mj-spacer height="3px" />
      </mj-column>
    </mj-section>`
      : ""
  }
    <mj-section background-color="#ffffff" border-radius="${accent ? "0 0 12px 12px" : "12px"}" padding="32px">
      <mj-column>
        ${body}
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;
}
