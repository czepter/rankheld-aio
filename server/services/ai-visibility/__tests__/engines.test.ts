import { describe, expect, it } from "vitest";

import { isLinked, isMentioned } from "../detection";
import { AI_ENGINES, findAiEngine } from "../engines";
import chatgptAnswer from "./fixtures/chatgpt-task-get.json";
import geminiAnswer from "./fixtures/gemini-task-get.json";
import aiModeAnswer from "./fixtures/google-ai-mode-task-get.json";

/**
 * The fixtures are the sample answers of the provider's `task_get` docs,
 * trimmed, with the line breaks of the published samples restored.
 */

function parsed(engine: keyof typeof AI_ENGINES, payload: unknown) {
  const result = AI_ENGINES[engine].parseResult(payload);
  if (result.kind !== "answer") throw new Error(result.kind);
  return result;
}

describe("engines", () => {
  it("are three, each with its paths and price", () => {
    expect(Object.keys(AI_ENGINES)).toEqual([
      "chatgpt",
      "gemini",
      "google_ai_mode",
    ]);
    expect(AI_ENGINES.chatgpt.taskPostPath).toBe(
      "/v3/ai_optimization/chat_gpt/llm_scraper/task_post",
    );
    expect(AI_ENGINES.chatgpt.tasksReadyPath).toBe(
      "/v3/ai_optimization/chat_gpt/llm_scraper/tasks_ready",
    );
    expect(AI_ENGINES.gemini.tasksReadyPath).toBe(
      "/v3/ai_optimization/gemini/llm_scraper/tasks_ready",
    );
    expect(AI_ENGINES.gemini.taskGetPath("abc")).toBe(
      "/v3/ai_optimization/gemini/llm_scraper/task_get/advanced/abc",
    );
    expect(AI_ENGINES.google_ai_mode.taskPostPath).toBe(
      "/v3/serp/google/ai_mode/task_post",
    );
    expect(AI_ENGINES.google_ai_mode.tasksReadyPath).toBe(
      "/v3/serp/google/ai_mode/tasks_ready",
    );
    for (const engine of Object.values(AI_ENGINES)) {
      expect(engine.listPriceUsd).toBe(0.0012);
    }
    expect(findAiEngine("constructor")).toBeUndefined();
  });

  it("build a task in the chosen market, with % and + encoded", () => {
    const task = AI_ENGINES.chatgpt.buildTask({
      question: "100% Öko + günstig?",
      locationCode: 2276,
      languageCode: "de",
      tag: "t",
    });
    expect(task).toEqual({
      keyword: "100%25 Öko %2B günstig?",
      location_code: 2276,
      language_code: "de",
      tag: "t",
    });
  });
});

describe("chatgpt", () => {
  const result = parsed("chatgpt", chatgptAnswer);

  it("reads the answer as text without images and link targets", () => {
    expect(result.answerText).toContain("Here’s a classic image of");
    expect(result.answerText).toContain("La Casa Del Caffe");
    expect(result.answerText).not.toContain("](");
    expect(result.answerText).not.toContain("upload.wikimedia.org/wikipedia");
  });

  it("takes the cited sources, not the search results or ads", () => {
    expect(result.sources.map((source) => source.url)).toEqual([
      "https://en.wikipedia.org/wiki/Albert_Einstein?utm_source=chatgpt.com",
      "https://www.biography.com/scientists/albert-einstein?utm_source=chatgpt.com",
      "https://en.wikipedia.org/wiki/Annus_mirabilis_papers?utm_source=chatgpt.com",
    ]);
    const urls = [...result.links, ...result.sources.map((s) => s.url)];
    expect(isLinked(urls, "britannica.com")).toBe(false);
    expect(isLinked(urls, "lacasadelcaffe.com")).toBe(true);
    const ad = chatgptAnswer.tasks[0]!.result[0]!.items.find(
      (item) => item.type === "chat_gpt_ad",
    ) as { url: string };
    expect(urls).not.toContain(ad.url);
  });
});

describe("gemini", () => {
  const result = parsed("gemini", geminiAnswer);

  it("reads text and sources", () => {
    expect(result.answerText).toContain("Albert Einstein is arguably");
    expect(result.sources[0]!.url).toContain("ukgermanconnection.org");
  });

  it("takes an inline source marker as a link, not as a mention", () => {
    expect(result.answerText).not.toContain("www.space.com");
    expect(isLinked(result.links, "space.com")).toBe(true);
    expect(
      isMentioned(result.answerText, {
        brandName: "Monash",
        brandVariants: [],
        domain: "monash.edu",
      }),
    ).toBe(false);
  });
});

describe("google ai mode", () => {
  const result = parsed("google_ai_mode", aiModeAnswer);

  it("reads the answer text of the overview", () => {
    expect(result.answerText).toContain("iPhone 16 series starts at");
    expect(result.answerText).toContain("Argos");
    expect(result.answerText).not.toContain("](");
    expect(result.answerText).not.toContain("[[1]]");
  });

  it("takes the references as sources and the inline links as links", () => {
    expect(
      result.sources.map((source) => new URL(source.url).hostname),
    ).toEqual(
      expect.arrayContaining(["www.cnet.com", "www.moneysupermarket.com"]),
    );
    expect(isLinked(result.links, "argos.co.uk")).toBe(true);
    expect(isLinked(result.links, "cnet.com")).toBe(true);
  });
});

describe("answers without content", () => {
  const fixtures = {
    chatgpt: chatgptAnswer,
    gemini: geminiAnswer,
    google_ai_mode: aiModeAnswer,
  };
  type Result = Record<string, unknown> & {
    items: Record<string, unknown>[];
  };

  /** The documented sample with its result changed. */
  function variant(
    engine: keyof typeof AI_ENGINES,
    change: (result: Result) => void,
  ) {
    const copy = structuredClone(fixtures[engine]) as unknown as {
      tasks: { result: Result[] }[];
    };
    change(copy.tasks[0]!.result[0]!);
    return AI_ENGINES[engine].parseResult(copy);
  }

  describe.each(["chatgpt", "gemini"] as const)("%s", (engine) => {
    it.each([
      ["an empty text", { markdown: "" }],
      ["a whitespace text", { markdown: " \n\t " }],
      ["nothing at all", { markdown: null, items: null, sources: null }],
    ])("reads %s as no answer", (_name, fields) => {
      expect(variant(engine, (r) => Object.assign(r, fields))).toEqual({
        kind: "no_answer",
      });
    });

    it.each([
      ["no markdown", { markdown: undefined }],
      ["a number as markdown", { markdown: 7 }],
      ["null markdown beside items", { markdown: null, items: [{}] }],
      ["items that are no list", { items: {} }],
      ["an unparsable item", { items: ["text"] }],
      ["sources that are no list", { sources: "x" }],
    ])("reads %s as malformed", (_name, fields) => {
      expect(variant(engine, (r) => Object.assign(r, fields))).toEqual({
        kind: "malformed",
      });
    });
  });

  describe("google_ai_mode", () => {
    const overview = (fields: object) => (result: Result) => {
      Object.assign(result.items[0]!, fields);
    };

    it.each([
      [
        "a result without an overview",
        (r: Result) => (r.items = [{ type: "organic" }]),
      ],
      ["an empty item list", (r: Result) => (r.items = [])],
      [
        "no items with a count of 0",
        (r: Result) => Object.assign(r, { items: null, items_count: 0 }),
      ],
      ["an empty overview", overview({ markdown: "  " })],
      ["a null overview", overview({ markdown: null, items: null })],
    ])("reads %s as no answer", (_name, change) => {
      expect(variant("google_ai_mode", change)).toEqual({ kind: "no_answer" });
    });

    it.each([
      ["no item list", (r: Result) => Object.assign(r, { items: undefined })],
      [
        "items that are no list",
        (r: Result) => Object.assign(r, { items: "x" }),
      ],
      [
        "an item without a type",
        (r: Result) => Object.assign(r, { items: [{}] }),
      ],
      ["a number as markdown", overview({ markdown: 7 })],
      ["an overview without markdown", overview({ markdown: undefined })],
      ["null markdown beside elements", overview({ markdown: null })],
    ])("reads %s as malformed", (_name, change) => {
      expect(variant("google_ai_mode", change)).toEqual({ kind: "malformed" });
    });
  });

  it.each(Object.values(AI_ENGINES))(
    "$key reads a missing result as malformed",
    (engine) => {
      for (const payload of [
        {},
        { tasks: [{ status_code: 20000, result: null }] },
        { tasks: [{ status_code: 20000, result: [] }] },
        { tasks: [{ status_code: 20000, result: ["x"] }] },
      ]) {
        expect(engine.parseResult(payload)).toEqual({ kind: "malformed" });
      }
    },
  );
});
