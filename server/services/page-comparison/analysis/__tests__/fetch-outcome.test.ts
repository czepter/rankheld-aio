import { describe, expect, it } from "vitest";

import { classifyFetch } from "../fetch-outcome";
import { comparisonSignals, fixture } from "../__helpers__/html";

type Input = Parameters<typeof classifyFetch>[0];

function input(
  over: Partial<Input> = {},
  html = fixture("blog-full.html"),
): Input {
  const { base } = comparisonSignals(html);
  return {
    firstStatus: 200,
    finalStatus: 200,
    error: null,
    contentType: "text/html; charset=utf-8",
    hasBody: true,
    signals: base,
    titleAndText: { title: base.title, text: "" },
    rawHtmlHead: html.slice(0, 65_536),
    ...over,
  };
}

const challenge = () => {
  const html = fixture("cookie-wall.html");
  const { base } = comparisonSignals(html);
  return input({
    signals: base,
    titleAndText: { title: base.title, text: "Checking your browser" },
    rawHtmlHead: html,
  });
};

describe("classifyFetch", () => {
  it("accepts a real page", () => {
    expect(classifyFetch(input())).toEqual({ kind: "ok" });
  });

  it.each([
    ["ABORTED", { kind: "failed", reason: "deadline" }],
    ["TIMEOUT", { kind: "failed", reason: "timeout" }],
    ["HOSTNAME_NOT_FOUND", { kind: "failed", reason: "network" }],
    ["DNS_LOOKUP_ERROR", { kind: "failed", reason: "network" }],
    ["REDIRECT_LOOP", { kind: "failed", reason: "redirect_loop" }],
    ["TOO_MANY_REDIRECTS", { kind: "failed", reason: "redirect_loop" }],
    ["PRIVATE_IP_DETECTED", { kind: "blocked", reason: "url_refused" }],
    ["INVALID_SCHEME", { kind: "blocked", reason: "url_refused" }],
    ["FETCH_FAILED", { kind: "failed", reason: "network" }],
  ])("maps the error %s", (code, expected) => {
    expect(
      classifyFetch(input({ error: { code }, finalStatus: null })),
    ).toEqual(expected);
  });

  it.each([
    [301, { kind: "failed", reason: "http_3xx" }],
    [401, { kind: "blocked", reason: "http_401" }],
    [403, { kind: "blocked", reason: "http_403" }],
    [429, { kind: "blocked", reason: "http_429" }],
    [451, { kind: "blocked", reason: "http_451" }],
    [404, { kind: "failed", reason: "http_404" }],
    [410, { kind: "failed", reason: "http_404" }],
    [418, { kind: "failed", reason: "http_4xx" }],
    [500, { kind: "failed", reason: "http_5xx" }],
    [503, { kind: "failed", reason: "http_5xx" }],
  ])("maps the status %s", (finalStatus, expected) => {
    expect(classifyFetch(input({ finalStatus }))).toEqual(expected);
  });

  it("blocks a 200 challenge page", () => {
    expect(classifyFetch(challenge())).toEqual({
      kind: "blocked",
      reason: "bot_challenge",
    });
  });

  it("calls a 403 and a 503 with a challenge body a bot challenge", () => {
    expect(classifyFetch({ ...challenge(), finalStatus: 403 })).toEqual({
      kind: "blocked",
      reason: "bot_challenge",
    });
    expect(classifyFetch({ ...challenge(), finalStatus: 503 })).toEqual({
      kind: "blocked",
      reason: "bot_challenge",
    });
  });

  it("keeps a short page with a captcha notice in the footer", () => {
    const html = `<!DOCTYPE html><html><head><title>Kontakt</title></head><body><main><h1>Kontakt</h1><p>Schreibt uns eine Nachricht, wir antworten innerhalb von zwei Tagen.</p></main><footer>Dieses Formular ist durch ein captcha geschützt. Access denied for bots is not our policy.</footer></body></html>`;
    const { base } = comparisonSignals(html);
    expect(
      classifyFetch(
        input({
          signals: base,
          titleAndText: {
            title: base.title,
            text: "Kontakt Schreibt uns eine Nachricht, wir antworten innerhalb von zwei Tagen.",
          },
          rawHtmlHead: html,
        }),
      ),
    ).toEqual({ kind: "ok" });
  });

  it("flags non-html, an empty body and an empty page", () => {
    expect(classifyFetch(input({ contentType: "application/pdf" }))).toEqual({
      kind: "failed",
      reason: "not_html",
    });
    expect(classifyFetch(input({ hasBody: false }))).toEqual({
      kind: "failed",
      reason: "empty_page",
    });
    expect(classifyFetch(input({ signals: null }))).toEqual({
      kind: "failed",
      reason: "empty_page",
    });
    const empty = comparisonSignals("<html><body></body></html>").base;
    expect(classifyFetch(input({ signals: empty }))).toEqual({
      kind: "failed",
      reason: "empty_page",
    });
  });
});
