/* KI-Sichtbarkeit (RANKH-110): the states a reader must tell apart, who may
   change what, access per project, and foreign answers shown as text only.
   Fixed data; no request leaves the test. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AiVisibilityQuestionDetailDto } from "~~/shared/types/ai-visibility";

import {
  DETAIL,
  INDEX,
  QUESTIONS,
  RESULTS,
  question,
  renderScreen,
  result,
  settingsView,
  visibleText,
} from "../test/ai-visibility-screen";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T10:00:00Z") });
});
afterEach(() => vi.useRealTimers());

/** The cell of one question and AI search, by the state it names. */
const cells = (html: string) =>
  [...html.matchAll(/data-result="([a-zA-Z]+)"/g)].map((match) => match[1]);

describe("KI-Sichtbarkeit: results", () => {
  it("shows no AI answer, not mentioned and failed as three different cells", async () => {
    const html = await renderScreen(INDEX);
    const text = visibleText(html);

    expect(cells(html)).toEqual([
      "mentionedLinked",
      "notMentioned",
      "noAnswer",
      "notMentioned",
      "failed",
      "unchecked",
    ]);
    expect(text).toContain("Keine KI-Antwort");
    expect(text).toContain("Nicht genannt Nicht verlinkt");
    expect(text).toContain("Fehlgeschlagen Ergebnis unbekannt");
    expect(text).toContain("Noch nicht geprüft Nächster Lauf 28.12.");
    expect(text).toContain("Google (KI-Modus)");
    expect(text).toContain("Letzter Lauf 21.12.2026, nächster 28.12.2026");
  });

  it("names a skipped run and its reason, and whom to ask about the limit", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        results: {
          latestRun: {
            periodStart: "2026-12-21",
            state: "skipped",
            skipReason: "spend_limit:project_month",
          },
          results: RESULTS.results.map((item) => ({
            ...item,
            periodStart: "2026-12-14",
          })),
        },
      }),
    );

    expect(text).toContain(
      "Lauf am 21.12.2026 ausgelassen: Ausgabenlimit des Projekts erreicht",
    );
    expect(text).toContain("Wende dich an ihn");
    expect(text).not.toMatch(/Ausgabenlimit ändern(?!\.)/);
    expect(text).toContain("Stand 21.12.");
  });

  it("warns when one AI search failed for every question of the run", async () => {
    const failed = {
      state: "failed" as const,
      mentioned: null,
      linked: null,
      failureCode: "provider_500",
    };
    const text = visibleText(
      await renderScreen(INDEX, {
        results: {
          ...RESULTS,
          results: [
            result(),
            result({ engine: "gemini", ...failed }),
            result({ questionCuid: "q22", engine: "gemini", ...failed }),
          ],
        },
      }),
    );
    expect(text).toContain(
      "Gemini war beim Lauf am 21.12.2026 nicht erreichbar",
    );
  });

  it("shows a running run with how many answers are in", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        results: {
          latestRun: {
            periodStart: "2026-12-21",
            state: "running",
            skipReason: null,
          },
          results: [
            result(),
            result({ engine: "gemini", state: "pending", mentioned: null }),
          ],
        },
      }),
    );
    expect(text).toContain("1 von 2 Antworten sind da");
    expect(text).toContain("Wird geprüft");
  });

  it("keeps a paused question with its last answers and a way to resume", async () => {
    const html = await renderScreen(INDEX, {
      questions: [QUESTIONS[0]!, { ...QUESTIONS[1]!, state: "paused" }],
    });
    expect(visibleText(html)).toContain("Pausiert");
    expect(html).toContain("data-resume");
  });
  it("shows an answer to an older wording as not checked yet", async () => {
    const html = await renderScreen(INDEX, {
      questions: [question("q1", "Neuer Wortlaut", "active", 3)],
    });
    const cells = [...html.matchAll(/data-result="([a-zA-Z]+)"/g)].map(
      (match) => match[1],
    );
    expect(cells).toEqual(["unchecked", "unchecked", "unchecked"]);
  });
});

describe("KI-Sichtbarkeit: states of the page", () => {
  it("is not there while the project has no access", async () => {
    await expect(
      renderScreen(INDEX, { settingsError: 404 }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      renderScreen(DETAIL, { settingsError: 404, route: { question: "q1" } }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("says when the results could not be loaded, with a retry", async () => {
    const text = visibleText(await renderScreen(INDEX, { failed: true }));
    expect(text).toContain("Die Ergebnisse konnten nicht geladen werden");
    expect(text).toContain("Erneut versuchen");
    expect(text).not.toContain("Nicht genannt");
  });

  it("starts with the question that the page answers", async () => {
    const html = await renderScreen(INDEX, {
      settings: settingsView({ enabled: false, costConfirmedAt: null }, 0),
      questions: [],
      results: { latestRun: null, results: [] },
    });
    expect(visibleText(html)).toContain("Nennen KI-Suchen deine Website?");
    expect(html).toContain("data-start");
  });

  it("names only the switched-on AI searches in the empty state", async () => {
    const html = await renderScreen(INDEX, {
      settings: {
        ...settingsView({ enabled: false, costConfirmedAt: null }, 0),
        engines: ["gemini", "chatgpt"],
      },
      questions: [],
      results: { latestRun: null, results: [] },
    });
    expect(visibleText(html)).toContain(
      "Rankheld prüft sie einmal pro Woche in ChatGPT und Gemini.",
    );
    expect(visibleText(html)).not.toContain("KI-Modus");
  });

  it("drops a switched-off AI search from the table", async () => {
    const html = await renderScreen(INDEX, {
      settings: { ...settingsView(), engines: ["chatgpt", "gemini"] },
    });
    expect(visibleText(html)).not.toContain("Google (KI-Modus)");
    expect(visibleText(html)).not.toContain("Keine KI-Antwort");
    const cells = [...html.matchAll(/data-result="([a-zA-Z]+)"/g)];
    expect(cells).toHaveLength(4);
  });

  it("says when the weekly check is switched off", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        settings: settingsView({ enabled: false }),
      }),
    );
    expect(text).toContain("Die wöchentliche Prüfung ist ausgeschaltet");
    expect(text).toContain("Wieder einschalten");
  });
});

describe("KI-Sichtbarkeit: rights", () => {
  it("lets a viewer read, but change nothing", async () => {
    const html = await renderScreen(INDEX, { role: "viewer" });
    const text = visibleText(html);

    expect(text).toContain("Du kannst die Ergebnisse ansehen.");
    /* The main actions are drawn locked, the row menu not at all. */
    expect(html.match(/data-locked/g)?.length).toBe(2);
    expect(html).not.toContain("data-add");
    expect(text).not.toContain("Pausieren");
    expect(text).not.toContain("Löschen");
  });

  it("does not offer a viewer to set anything up", async () => {
    const html = await renderScreen(INDEX, {
      role: "viewer",
      settings: settingsView({ enabled: false, costConfirmedAt: null }, 0),
      questions: [],
      results: { latestRun: null, results: [] },
    });
    expect(visibleText(html)).toContain(
      "Fragen anlegen kann nur, wer das Projekt bearbeiten darf.",
    );
    expect(html).not.toContain("data-start");
  });

  it("gives an owner the actions", async () => {
    const html = await renderScreen(INDEX, { role: "owner" });
    expect(html).toContain("data-add");
    expect(html).not.toContain("data-locked");
    expect(visibleText(html)).toContain("Pausieren");
  });
});

const detail = (
  over: Partial<AiVisibilityQuestionDetailDto> = {},
): AiVisibilityQuestionDetailDto => ({
  ...question(
    "q1",
    "Welcher Fotograf in Jena macht natürliche Hochzeitsfotos?",
    "active",
    2,
  ),
  versions: [
    {
      id: 1,
      text: "Hochzeitsfotograf Jena Empfehlung",
      createdAt: "2026-11-01T00:00:00.000Z",
    },
    {
      id: 2,
      text: "Welcher Fotograf in Jena macht natürliche Hochzeitsfotos?",
      createdAt: "2026-12-10T00:00:00.000Z",
    },
  ],
  results: [
    {
      ...result({ versionId: 2 }),
      answerText:
        'Beispiel Studio begleitet Hochzeiten. <img src=x onerror="alert(1)"><script>alert(1)</script>',
      sources: [
        {
          url: "https://beispiel-studio.de/hochzeit",
          title: "Hochzeit <b>fett</b>",
          domain: "beispiel-studio.de",
        },
        {
          url: "javascript:alert(1)",
          title: "Böse Quelle",
          domain: "evil.example",
        },
      ],
    },
    {
      ...result({
        versionId: 1,
        periodStart: "2026-12-07",
        questionText: "Hochzeitsfotograf Jena Empfehlung",
        mentioned: false,
        linked: false,
      }),
      answerText: "Alt",
      sources: [],
    },
    {
      ...result({
        versionId: 2,
        engine: "google_ai_mode",
        state: "no_answer",
        mentioned: null,
        linked: null,
      }),
      answerText: null,
      sources: [],
    },
  ],
  ...over,
});

describe("KI-Sichtbarkeit: one question", () => {
  it("prints the answer and source titles as text, never as markup", async () => {
    const html = await renderScreen(DETAIL, {
      detail: detail(),
      route: { question: "q1" },
    });

    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<b>fett");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("Hochzeit &lt;b&gt;fett&lt;/b&gt;");
    /* The brand is marked, as text. */
    expect(html).toMatch(/<mark[^>]*>Beispiel Studio<\/mark>/);
  });

  it("links only http(s) sources, without opener or referrer", async () => {
    const html = await renderScreen(DETAIL, {
      detail: detail(),
      route: { question: "q1" },
    });

    expect(html).not.toContain("javascript:");
    const links = [...html.matchAll(/<a [^>]*href="(https?:[^"]+)"[^>]*>/g)];
    expect(links.map((link) => link[1])).toEqual([
      "https://beispiel-studio.de/hochzeit",
    ]);
    expect(links[0]![0]).toContain('rel="noopener noreferrer"');
    expect(visibleText(html)).toContain("Böse Quelle");
    expect(visibleText(html)).toContain("Deine Website");
  });

  it("keeps the runs of an older wording apart", async () => {
    const text = visibleText(
      await renderScreen(DETAIL, {
        detail: detail(),
        route: { question: "q1" },
      }),
    );
    expect(text).toContain(
      "Bis 07.12.2026 lautete die Frage: „Hochzeitsfotograf Jena Empfehlung“",
    );
    expect(text).toContain("Genannt, verlinkt");
    expect(text).toContain("Nicht genannt, nicht verlinkt");
  });

  it("names the state of each AI search on its tab", async () => {
    const html = await renderScreen(DETAIL, {
      detail: detail(),
      route: { question: "q1" },
    });
    expect(cells(html).slice(0, 3)).toEqual([
      "mentionedLinked",
      "unchecked",
      "noAnswer",
    ]);
  });

  it("keeps the answers of a switched-off AI search readable", async () => {
    const html = await renderScreen(DETAIL, {
      settings: { ...settingsView(), engines: ["gemini"] },
      detail: detail(),
      route: { question: "q1" },
    });
    const text = visibleText(html);
    /* ChatGPT is off but answered before; Google (KI-Modus) is off as well. */
    expect(html.match(/data-engine-off/g)).toHaveLength(2);
    expect(text).toContain("Wird nicht mehr geprüft");
    expect(text).toContain("Antwort vom 21.12.2026");
    expect(text).toContain("Beispiel Studio begleitet Hochzeiten.");
    expect(text).toContain("Bisherige Läufe");
    /* The panel shows the last answer, not "noch nicht geprüft". */
    expect(html).toContain('data-shown="mentionedLinked"');
  });

  it("says when the question is gone", async () => {
    const text = visibleText(
      await renderScreen(DETAIL, {
        detailMissing: true,
        route: { question: "gone" },
      }),
    );
    expect(text).toContain("Diese Frage gibt es nicht mehr.");
    expect(text).toContain("Zur Übersicht");
  });
});

describe("KI-Sichtbarkeit: AI searches waiting for a confirmation", () => {
  const waiting = () => ({
    ...settingsView(),
    activeEngines: ["chatgpt", "google_ai_mode"],
    pendingEngines: ["gemini"],
  });

  it.each([
    [null, true],
    ["owner", true],
    ["editor", true],
    ["viewer", false],
  ] as const)("shows the notice to %s", async (role, button) => {
    const html = await renderScreen(INDEX, { settings: waiting(), role });

    expect(visibleText(html)).toContain("Gemini wartet auf deine Bestätigung");
    expect(html.includes("data-confirm-engines")).toBe(button);
    expect(visibleText(html).includes("KI-Suchen bestätigen")).toBe(button);
  });

  it("shows no next run for a waiting AI search", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        settings: waiting(),
        results: { latestRun: null, results: [] },
      }),
    );

    expect(text).toContain("Noch nicht geprüft Wartet auf Bestätigung");
  });

  it("shows no notice while everything is confirmed", async () => {
    const html = await renderScreen(INDEX);
    expect(html).not.toContain('data-note="pending-engines"');
  });
});
