// Shared MJML envelope for every transactional email.
//
// MJML compiles to email-client-safe HTML (tables, inlined styles, Outlook
// VML where needed). The boilerplate uses one section/column per email so
// the templates only need to fill `body` with `<mj-text>` / `<mj-button>`.
//
// Width capped at 520px by mj-section's default; backgrounds chosen to read
// well in both light and dark email clients.

export type LayoutArgs = {
  locale: string;
  preview: string;
  body: string;
};

export function layout({ locale, preview, body }: LayoutArgs): string {
  return `<mjml lang="${locale}">
  <mj-head>
    <mj-title>${preview}</mj-title>
    <mj-preview>${preview}</mj-preview>
    <mj-attributes>
      <mj-all font-family="Inter, Arial, sans-serif" color="#0f172a" />
      <mj-text line-height="1.5" />
    </mj-attributes>
  </mj-head>
  <mj-body background-color="#f6f7fb" width="520px">
    <mj-section background-color="#ffffff" border-radius="12px" padding="32px">
      <mj-column>
        ${body}
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;
}
