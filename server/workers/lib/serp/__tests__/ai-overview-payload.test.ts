import { describe, expect, it } from "vitest";
import { parseSerpPayload } from "../dataforseo";

const parse = (block: Record<string, unknown>) =>
  parseSerpPayload({
    tasks: [
      {
        id: "t",
        tag: "run:1",
        result: [
          { items: [{ type: "ai_overview", rank_absolute: 1, ...block }] },
        ],
      },
    ],
  });

const reference = (name: string, text?: string) => ({
  type: "ai_overview_reference",
  url: `https://${name}.de/page`,
  domain: `${name}.de`,
  title: name,
  text,
});

describe("ai overview answer", () => {
  it("reads the sections with the pages each one names", () => {
    const result = parse({
      items: [
        {
          type: "ai_overview_element",
          title: "**Lage**",
          text: "Das Gut liegt [abseits](https://x.de).",
          references: [reference("a", "Passage A")],
        },
        {
          type: "ai_overview_element",
          markdown: "## Feiern\nIm **Saal**. [[1]](https://b.de/page)",
          references: [reference("b")],
        },
        { type: "ai_overview_video_element", url: "https://v.de/1" },
      ],
    });
    expect(result.aiOverviewSections).toEqual([
      {
        title: "Lage",
        text: "Das Gut liegt abseits.",
        sourceUrls: ["https://a.de/page"],
      },
      {
        title: null,
        text: "Feiern\nIm Saal.",
        sourceUrls: ["https://b.de/page"],
      },
    ]);
  });

  it("keeps each cited page's passage, also for pages only a section names", () => {
    const result = parse({
      references: [reference("a")],
      items: [
        {
          type: "ai_overview_element",
          text: "Antwort",
          references: [
            reference("a", "Passage A"),
            reference("b", "Passage B"),
          ],
        },
      ],
    });
    expect(
      result.featureItems.map((item) => [item.domain, item.passage]),
    ).toEqual([
      ["a.de", "Passage A"],
      ["b.de", "Passage B"],
    ]);
  });

  it("reads the components of an expandable element", () => {
    const result = parse({
      items: [
        {
          type: "ai_overview_expanded_element",
          components: [
            { title: "Eins", text: "Erstens", references: [reference("a")] },
          ],
        },
      ],
    });
    expect(result.aiOverviewSections).toEqual([
      { title: "Eins", text: "Erstens", sourceUrls: ["https://a.de/page"] },
    ]);
  });

  it("falls back to the block's markdown when no element carries text", () => {
    expect(parse({ markdown: "Nur **hier**." }).aiOverviewSections).toEqual([
      { title: null, text: "Nur hier.", sourceUrls: [] },
    ]);
  });

  it("is empty for a block without any text", () => {
    const result = parse({ references: [reference("a")] });
    expect(result.aiOverviewSections).toEqual([]);
    expect(result.featureItems[0]).not.toHaveProperty("passage");
  });
});
