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
            createdAt: "2026-12-21T08:00:00.000Z",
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
            createdAt: "2026-12-21T08:00:00.000Z",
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

  const SPENDER = "Gemini wartet auf deine Bestätigung";
  /* A viewer cannot confirm: the notice says who can (RANKH-133 8). */
  const READER =
    "Gemini wartet auf Bestätigung durch einen Bearbeiter oder Besitzer";

  it.each([
    [null, true],
    ["owner", true],
    ["editor", true],
    ["viewer", false],
  ] as const)("shows the notice to %s", async (role, button) => {
    const html = await renderScreen(INDEX, { settings: waiting(), role });

    expect(visibleText(html)).toContain(button ? SPENDER : READER);
    expect(visibleText(html)).not.toContain(button ? READER : SPENDER);
    expect(html.includes("data-confirm-engines")).toBe(button);
    expect(visibleText(html).includes("KI-Suchen bestätigen")).toBe(button);
  });

  it("says the same in English, per role", async () => {
    const owner = visibleText(
      await renderScreen(INDEX, {
        settings: waiting(),
        role: "owner",
        locale: "en",
      }),
    );
    const viewer = visibleText(
      await renderScreen(INDEX, {
        settings: waiting(),
        role: "viewer",
        locale: "en",
      }),
    );
    expect(owner).toContain("Gemini is waiting for your confirmation");
    expect(viewer).toContain(
      "Gemini is waiting for confirmation by an editor or owner",
    );
  });

  it("says to resume a question first while every question is paused", async () => {
    const paused = QUESTIONS.map((item) => ({
      ...item,
      state: "paused" as const,
    }));
    const text = visibleText(
      await renderScreen(INDEX, {
        settings: waiting(),
        questions: paused,
        role: "owner",
      }),
    );
    expect(text).toContain(
      "Gemini wartet auf deine Bestätigung Setze zuerst eine Frage fort.",
    );
    expect(text).not.toContain("KI-Suchen bestätigen");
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

describe("KI-Sichtbarkeit: the day a run took place (RANKH-140)", () => {
  /* Thursday 24.12.2026: the week's Monday is the 21st. */
  const thursday = "2026-12-24T09:30:00.000Z";
  const run = (
    state: "done" | "skipped" | "running",
    createdAt = thursday,
    skipReason: string | null = null,
  ) => ({ periodStart: "2026-12-21", createdAt, state, skipReason });

  it("names the Thursday in the header, not the Monday of the week", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        results: {
          latestRun: run("done"),
          results: RESULTS.results.map((item) => ({
            ...item,
            runCreatedAt: thursday,
          })),
        },
      }),
    );
    expect(text).toContain("Letzter Lauf 24.12.2026, nächster 28.12.2026");
    expect(text).not.toContain("21.12.2026");
  });

  it("names the day a skipped run was taken over, without earlier results", async () => {
    const html = await renderScreen(INDEX, {
      results: {
        latestRun: run("skipped", thursday, "provider_not_configured"),
        results: [],
      },
    });
    const text = visibleText(html);
    expect(text).toContain("Lauf am 24.12.2026 ausgelassen");
    expect(text).toContain("Letzter Lauf 24.12.2026");
    expect(text).toContain(
      "Für den ausgelassenen Lauf wurde nichts berechnet.",
    );
    expect(text).not.toContain("Ergebnisse davor");
  });

  it("points to the results before a skipped run when there are some", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        results: {
          latestRun: run("skipped", thursday, "spend_limit:project_month"),
          results: RESULTS.results.map((item) => ({
            ...item,
            periodStart: "2026-12-14",
            runCreatedAt: "2026-12-14T08:00:00.000Z",
          })),
        },
      }),
    );
    expect(text).toContain(
      "Du siehst die letzten Ergebnisse davor. Für den ausgelassenen Lauf wurde nichts berechnet.",
    );
  });

  it("says the same in English", async () => {
    const without = visibleText(
      await renderScreen(INDEX, {
        locale: "en",
        results: {
          latestRun: run("skipped", thursday, "no_active_questions"),
          results: [],
        },
      }),
    );
    expect(without).toContain("The skipped run was not charged.");
    expect(without).not.toContain("results from before");
    expect(without).toContain("12/24/2026");

    const withEarlier = visibleText(
      await renderScreen(INDEX, {
        locale: "en",
        results: {
          latestRun: run("skipped", thursday, "no_active_questions"),
          results: RESULTS.results.map((item) => ({
            ...item,
            periodStart: "2026-12-14",
          })),
        },
      }),
    );
    expect(withEarlier).toContain(
      "You are seeing the results from before. The skipped run was not charged.",
    );
  });

  it("names the day of a running run", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        results: {
          latestRun: run("running"),
          results: [
            result({ runCreatedAt: thursday }),
            result({
              engine: "gemini",
              state: "pending",
              mentioned: null,
              runCreatedAt: thursday,
            }),
          ],
        },
      }),
    );
    expect(text).toContain("Lauf vom 24.12.2026: 1 von 2 Antworten sind da");
  });

  /* The day is the UTC day, as for every date of this feature: it always lies
     in the run's week, also for a run shortly before or after midnight. */
  it.each([
    ["2026-12-27T23:30:00.000Z", "27.12.2026"],
    ["2026-12-21T00:10:00.000Z", "21.12.2026"],
  ])("a run at %s took place on %s", async (createdAt, shown) => {
    const text = visibleText(
      await renderScreen(INDEX, {
        results: { latestRun: run("done", createdAt), results: [] },
      }),
    );
    expect(text).toContain(`Letzter Lauf ${shown}`);
  });

  it("lists every run of a question by the day it took place", async () => {
    const html = await renderScreen(DETAIL, {
      route: { question: "q1" },
      detail: {
        ...detail(),
        results: detail().results.map((item) =>
          item.periodStart === "2026-12-21"
            ? { ...item, runCreatedAt: thursday }
            : { ...item, runCreatedAt: "2026-12-09T08:00:00.000Z" },
        ),
      },
    });
    const days = [...html.matchAll(/data-run-day[^>]*>([^<]+)</g)].map(
      (match) => match[1],
    );
    expect(days).toEqual(["24.12.2026", "09.12.2026"]);
    expect(visibleText(html)).toContain(
      "Bis 09.12.2026 lautete die Frage: „Hochzeitsfotograf Jena Empfehlung“",
    );
  });
});

describe("KI-Sichtbarkeit: loading errors", () => {
  it("shows the error state when the question detail fails to load", async () => {
    const html = await renderScreen(DETAIL, {
      route: { question: "q1" },
      detail: detail(),
      failedRequests: ["ai-visibility-question"],
    });
    expect(html).toContain('data-state="failed"');
    expect(visibleText(html)).toContain(
      "Die Ergebnisse konnten nicht geladen werden",
    );
    expect(visibleText(html)).not.toContain("Diese Frage gibt es nicht mehr.");
  });

  it("shows the error state, not the empty one, when only the questions fail", async () => {
    const html = await renderScreen(INDEX, {
      settings: settingsView({ enabled: false }),
      failedRequests: ["ai-visibility-questions"],
    });
    expect(html).toContain('data-state="failed"');
    expect(html).not.toContain('data-state="empty"');
    expect(visibleText(html)).not.toContain("Nennen KI-Suchen deine Website?");
  });
});

describe("KI-Sichtbarkeit: no next run while nothing will run", () => {
  const empty = { latestRun: null, results: [] };
  const paused = [
    QUESTIONS[0]!,
    { ...QUESTIONS[1]!, state: "paused" as const },
  ];

  it.each([
    ["de", "Noch nicht geprüft Nächster Lauf 28.12."],
    ["en", "Not checked yet Next run"],
  ] as const)(
    "%s: names none in the cells of a paused question",
    async (locale, unchecked) => {
      const active = visibleText(
        await renderScreen(INDEX, { locale, results: empty }),
      );
      const half = visibleText(
        await renderScreen(INDEX, {
          locale,
          results: empty,
          questions: paused,
        }),
      );

      expect(active.split(unchecked)).toHaveLength(7);
      expect(half.split(unchecked)).toHaveLength(4);
    },
  );

  it.each([
    ["de", "Nächster Lauf", "nächster"],
    ["en", "Next run", ", next"],
  ] as const)(
    "%s: names none anywhere while the check is off",
    async (locale, next, header) => {
      for (const results of [empty, RESULTS]) {
        const text = visibleText(
          await renderScreen(INDEX, {
            locale,
            results,
            settings: settingsView({ enabled: false }),
          }),
        );
        expect(text).not.toContain(next);
        expect(text).not.toContain(header);
      }
    },
  );

  it("drops the next run from the header with every question paused", async () => {
    const all = QUESTIONS.map((item) => ({
      ...item,
      state: "paused" as const,
    }));
    const text = visibleText(await renderScreen(INDEX, { questions: all }));

    expect(text).toContain("Letzter Lauf 21.12.2026");
    expect(text).not.toMatch(/nächster|Nächster Lauf/);
  });

  it("announces no next attempt for a failed AI search while off", async () => {
    const failed = {
      state: "failed" as const,
      mentioned: null,
      linked: null,
      failureCode: "provider_500",
    };
    const text = visibleText(
      await renderScreen(INDEX, {
        settings: settingsView({ enabled: false }),
        results: {
          ...RESULTS,
          results: [
            result({ engine: "gemini", ...failed }),
            result({ questionCuid: "q22", engine: "gemini", ...failed }),
          ],
        },
      }),
    );
    expect(text).toContain("Gemini war beim Lauf am 21.12.2026 nicht");
    expect(text).not.toContain("nächste Versuch");
  });

  it("still says that a waiting AI search waits, while paused", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        settings: {
          ...settingsView(),
          activeEngines: ["chatgpt", "google_ai_mode"],
          pendingEngines: ["gemini"],
        },
        questions: [{ ...QUESTIONS[0]!, state: "paused" }],
        results: empty,
      }),
    );
    expect(text).toContain("Noch nicht geprüft Wartet auf Bestätigung");
  });

  const unchecked = detail({ results: [] });

  it.each([
    ["de", { state: "paused" }, {}, "Die Frage ist pausiert."],
    ["en", { state: "paused" }, {}, "The question is paused."],
    [
      "de",
      {},
      { enabled: false },
      "Die wöchentliche Prüfung ist ausgeschaltet.",
    ],
    ["en", {}, { enabled: false }, "The weekly check is switched off."],
  ] as const)(
    "%s: says on the question page why nothing is checked (%o %o)",
    async (locale, question, settings, said) => {
      const text = visibleText(
        await renderScreen(DETAIL, {
          locale,
          settings: settingsView(settings),
          detail: { ...unchecked, ...question },
          route: { question: "q1" },
        }),
      );

      expect(text).toContain(said);
      expect(text).not.toMatch(
        /Nächster Lauf|erste Prüfung läuft|Next run|first check/,
      );
    },
  );

  it("names no next attempt under a failed answer of a paused question", async () => {
    const failed = detail({
      state: "paused",
      results: [
        {
          ...result({
            versionId: 2,
            state: "failed",
            mentioned: null,
            linked: null,
          }),
          answerText: null,
          sources: [],
        },
      ],
    });
    const text = visibleText(
      await renderScreen(DETAIL, {
        detail: failed,
        route: { question: "q1" },
      }),
    );
    expect(text).toContain("Fehlgeschlagen am");
    expect(text).not.toContain("nächste Versuch");
  });
});

/* RANKH-133 (14, 15): a limit greys "Fortsetzen" and "KI-Suchen bestätigen".
   The reason stands next to them without a click, once per view, with the
   texts of every other paid button; an admin is sent to the binding limit. */
describe("KI-Sichtbarkeit: buttons a limit blocks", () => {
  const NOTE_ID = "ai-visibility-limit-note";
  const USED_UP = {
    kind: "accountMonth",
    reached: true,
    resumesOn: null,
  } as const;
  /* One active question, two paused ones and an AI search to confirm. */
  const crowded = {
    settings: {
      ...settingsView(),
      activeEngines: ["chatgpt", "google_ai_mode"],
      pendingEngines: ["gemini"],
    },
    questions: [
      question(
        "q1",
        "Welcher Fotograf in Jena macht natürliche Hochzeitsfotos?",
      ),
      question(
        "q22",
        "Was kostet ein Hochzeitsfotograf in Thüringen?",
        "paused",
      ),
      question("q333", "Wer fotografiert Hochzeiten in Weimar?", "paused"),
    ],
  };
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  /* The opening tags of the grey buttons. */
  const buttons = (html: string, marker: string) =>
    [...html.matchAll(/<button[^>]*>/g)]
      .map((match) => match[0])
      .filter((tag) => tag.includes(marker));

  it.each([
    ["de", "Das Monatsbudget des Kontos ist verbraucht.", "Wende dich an ihn"],
    ["en", "monthly budget is used up.", "admin"],
  ] as const)(
    "%s: says why once for two paused questions and the confirmation, beside the grey buttons",
    async (locale, reason, ask) => {
      const html = await renderScreen(INDEX, {
        ...crowded,
        blocked: USED_UP,
        locale,
      });
      const text = visibleText(html);

      expect(count(html, "data-paid-blocked")).toBe(1);
      expect(count(html, `id="${NOTE_ID}"`)).toBe(1);
      expect(count(text, reason)).toBe(1);
      expect(text).toContain(ask);
      expect(count(html, "data-ask-admin")).toBe(1);
      const grey = [
        ...buttons(html, "data-resume"),
        ...buttons(html, "data-confirm-engines"),
      ];
      expect(grey).toHaveLength(3);
      for (const tag of grey) {
        expect(tag).toContain("disabled");
        expect(tag).toContain(`aria-describedby="${NOTE_ID}"`);
      }
    },
  );

  it("names a limit too small for any task the way the other buttons do", async () => {
    const text = visibleText(
      await renderScreen(INDEX, {
        ...crowded,
        blocked: {
          kind: "accountMonth",
          reached: true,
          resumesOn: null,
          tooSmall: true,
        },
      }),
    );

    expect(count(text, "Das Ausgabenlimit reicht nicht.")).toBe(1);
    expect(text).toContain("Wende dich an ihn");
  });

  it("names the day a used up cap ends, without the admin sentence", async () => {
    const html = await renderScreen(INDEX, {
      ...crowded,
      blocked: { kind: "accountMonth", reached: true, resumesOn: "2027-01-01" },
    });

    expect(visibleText(html)).toContain(
      "Das Monatsbudget des Kontos ist verbraucht. Weiter ab 01.01.2027.",
    );
    expect(html).not.toContain("data-ask-admin");
  });

  it("shows it on the page of a paused question too", async () => {
    const html = await renderScreen(DETAIL, {
      detail: { ...detail(), state: "paused" },
      route: { question: "q1" },
      blocked: USED_UP,
    });

    expect(count(html, "data-paid-blocked")).toBe(1);
    const [tag] = buttons(html, "data-resume");
    expect(tag).toContain(`aria-describedby="${NOTE_ID}"`);
  });

  it("shows nothing without a limit, and no pointer from the buttons", async () => {
    const html = await renderScreen(INDEX, crowded);

    expect(html).not.toContain("data-paid-blocked");
    expect(html).not.toContain("aria-describedby");
  });

  it("shows no note to someone who may not spend", async () => {
    const html = await renderScreen(INDEX, {
      ...crowded,
      blocked: USED_UP,
      role: "viewer",
    });

    expect(html).not.toContain("data-paid-blocked");
  });

  const changeLink = (html: string) =>
    [...html.matchAll(/<a[^>]*data-change-limit[^>]*>/g)].map((m) => m[0]);

  it("sends an admin to the owner in the user administration when the account cap blocks", async () => {
    const html = await renderScreen(INDEX, {
      ...crowded,
      blocked: USED_UP,
      admin: true,
      spend: { adminLimit: { binding: "account", ownerId: "owner-1" } },
    });

    const links = changeLink(html);
    expect(links).toHaveLength(1);
    expect(links[0]).toContain('to="/admin/users/owner-1"');
  });

  it.each([
    ["the account cap", "account", "/admin/users/owner-1"],
    ["the project limit", "project", "/admin/dataforseo"],
    ["an instance limit", "instance", "/admin/dataforseo"],
  ] as const)(
    "sends an admin to where %s is changed from a skipped run",
    async (_, binding, target) => {
      const html = await renderScreen(INDEX, {
        admin: true,
        spend: { adminLimit: { binding, ownerId: "owner-1" } },
        results: {
          latestRun: {
            periodStart: "2026-12-21",
            createdAt: "2026-12-21T08:00:00.000Z",
            state: "skipped",
            skipReason: "spend_limit:project_month",
          },
          results: [],
        },
      });

      const links = changeLink(html);
      expect(links).toHaveLength(1);
      expect(links[0]).toContain(`to="${target}"`);
    },
  );
});
