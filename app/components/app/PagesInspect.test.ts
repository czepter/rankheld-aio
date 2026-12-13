import { describe, expect, it } from "vitest";

import { renderPageComponent, textOf } from "../../test/render-page-component";

const bar = async (props: Record<string, unknown> = {}) =>
  renderPageComponent("app/components/app/PagesInspectBar.vue", {
    selected: 0,
    running: 0,
    done: null,
    max: 10,
    connection: { state: "connected", propertyUrl: "https://a.de/" },
    quota: { dayRemaining: 1937, dayLimit: 2000 },
    settingsPath: "/settings",
    ...props,
  });

const line = async (value: Record<string, unknown>) =>
  textOf(
    await renderPageComponent("app/components/app/InspectionResultLine.vue", {
      line: value,
      property: "https://a.de/",
      settingsPath: "/settings",
    }),
  );

describe("PagesInspectBar", () => {
  it("cannot check before a page is selected", async () => {
    const html = await bar();
    expect(textOf(html)).toContain("Keine Seite ausgewählt");
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  it("refuses more than ten pages", async () => {
    const html = await bar({ selected: 11 });
    expect(textOf(html)).toContain("11 Seiten ausgewählt Auswahl aufheben");
    expect(textOf(html)).toContain("höchstens 10 Seiten je Prüfung");
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  it("counts while running and afterwards", async () => {
    expect(textOf(await bar({ selected: 3, running: 3 }))).toContain(
      "3 Seiten werden geprüft",
    );
    const done = textOf(await bar({ selected: 3, done: { ok: 2, total: 3 } }));
    expect(done).toContain("2 von 3 geprüft, 1 Fehler Ergebnis schließen");
    expect(done).toContain("Erneut prüfen");
  });

  it("asks for a connection when there is none", async () => {
    const text = textOf(await bar({ connection: { state: "missing" } }));
    expect(text).toContain("Search Console ist nicht verbunden.");
    expect(text).toContain("Search Console verbinden");
  });
});

describe("InspectionResultLine", () => {
  it("words an answer with what changed since the last check", async () => {
    const answer = {
      kind: "answer",
      verdict: "PASS",
      coverageState: "Submitted and indexed",
      previousDate: "05.12.",
      changed: false,
    };
    expect(await line(answer)).toBe(
      "Indexiert Gesendet und indexiert · unverändert seit 05.12.",
    );
    expect(await line({ ...answer, previousDate: null })).toContain("· neu");
  });

  it.each([
    [
      "timeout",
      "Fehler Google hat nicht rechtzeitig geantwortet. Erneut versuchen",
    ],
    ["permission", "Fehler Keine Berechtigung für diese Property."],
    ["outside", "Nicht geprüft Liegt nicht in der Property https://a.de/."],
    [
      "day",
      "Kontingent Tageskontingent von Google für diese Property erreicht. Neue Prüfungen sind morgen wieder möglich.",
    ],
    [
      "reauth",
      "Verbindung Die Verbindung zur Search Console ist abgelaufen. Erneut verbinden",
    ],
  ])("words the problem %s", async (problem, text) => {
    expect(await line({ kind: "problem", problem })).toBe(text);
  });
});
