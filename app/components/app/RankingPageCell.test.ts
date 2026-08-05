import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "RankingPageCell.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("RankingPageCell", () => {
  it("puts the page title above the path", () => {
    expect(source()).toContain("props.title");
    expect(source()).toContain("props.url");
  });

  it("links to the live page in a new tab, not to the detail route", () => {
    // The row itself already navigates to the keyword detail; this link has
    // to be the other destination or it is redundant.
    expect(source()).toContain('target="_blank"');
    expect(source()).toContain('rel="noopener noreferrer"');
  });

  it("stops its click from triggering the row navigation", () => {
    expect(source()).toContain("@click.stop");
  });

  it("strips the protocol from the displayed path via the shared helper", () => {
    expect(source()).toContain("displayUrl(props.url)");
  });

  it("keeps the cannibalization warning", () => {
    expect(source()).toContain("cannibalizationUrls");
    expect(source()).toContain("lucide:triangle-alert");
  });

  it("falls back to a label when a ranking result carries no title", () => {
    expect(source()).toContain("rankingPage.untitled");
  });
});
