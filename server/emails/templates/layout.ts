// Shared MJML envelope for every email.
//
// MJML compiles to email-client-safe HTML (tables, inlined styles, Outlook
// VML where needed). The envelope draws the page in the app's shell grey, the
// Rankheld mark above the card, and one white card with the app's hairline
// ring; templates fill the card with blocks from ./theme.ts.
//
// The mail declares itself light-only. Without that, Apple Mail in dark mode
// repaints the white card dark on its own and the tinted alert rows and
// status colours lose their contrast; a deliberate light mail reads better
// than a half-inverted one.
//
// Every element's default padding is zeroed here, so a template's spacing is
// exactly the padding it writes, not MJML's 10px/25px default plus that.

import { esc, normalizeEmailLocale } from "../i18n";
import { COLORS, SANS, brand } from "./theme";

export type LayoutArgs = {
  locale: string;
  preview: string;
  body: string;
};

export function layout({ locale, preview, body }: LayoutArgs): string {
  const safeLocale = normalizeEmailLocale(locale);
  return `<mjml lang="${esc(safeLocale)}">
  <mj-head>
    <mj-title>${esc(preview)}</mj-title>
    <mj-preview>${esc(preview)}</mj-preview>
    <mj-attributes>
      <mj-all font-family="${SANS}" color="${COLORS.ink}" />
      <mj-text padding="0" line-height="1.5" />
      <mj-button padding="0" />
      <mj-divider padding="0" />
    </mj-attributes>
    <mj-raw>
      <meta name="color-scheme" content="light only" />
      <meta name="supported-color-schemes" content="light only" />
    </mj-raw>
    <mj-style>
      :root { color-scheme: light only; supported-color-schemes: light only; }
      @media only screen and (max-width: 480px) {
        .rh-card > table > tbody > tr > td { padding: 28px 22px !important; }
        .rh-stack { display: block !important; width: 100% !important; padding: 0 0 8px !important; box-sizing: border-box; }
      }
      @media only screen and (min-width: 481px) {
        .rh-desk { display: table-cell !important; }
      }
    </mj-style>
  </mj-head>
  <mj-body background-color="${COLORS.page}" width="560px">
    <mj-section padding="32px 4px 16px">
      <mj-column>
        ${brand()}
      </mj-column>
    </mj-section>
    <mj-section css-class="rh-card" background-color="${COLORS.card}" border="1px solid ${COLORS.cardLine}" border-radius="12px" padding="40px">
      <mj-column>
        ${body}
      </mj-column>
    </mj-section>
    <mj-section padding="0 0 32px">
      <mj-column>
        <mj-spacer height="1px" />
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;
}
