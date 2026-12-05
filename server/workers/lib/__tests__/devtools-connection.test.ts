import { describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";

import { createRenderer } from "../browser-render";

/**
 * A DevTools endpoint in this process that never finishes loading a page, and
 * records the order in which commands and the disconnect arrive.
 */
async function silentBrowser() {
  const seen: string[] = [];
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise((ready) => server.once("listening", ready));
  let navigated = () => {};
  const navigating = new Promise<void>((done) => (navigated = done));
  let disconnected = () => {};
  const gone = new Promise<void>((done) => (disconnected = done));

  server.on("connection", (socket) => {
    socket.on("message", (data) => {
      const { id, method } = JSON.parse(data.toString());
      seen.push(method);
      socket.send(JSON.stringify({ id, result: {} }));
      if (method === "Page.navigate") navigated();
    });
    socket.on("close", () => {
      seen.push("disconnect");
      disconnected();
    });
  });

  const { port } = server.address() as { port: number };
  return {
    endpoint: `ws://127.0.0.1:${port}/`,
    seen,
    navigating,
    gone,
    stop: () => new Promise((done) => server.close(done)),
  };
}

describe("a render over a real WebSocket", () => {
  // Disconnecting first would let the browser send what is still paused.
  it("closes the browser before it disconnects when the render times out", async () => {
    const browser = await silentBrowser();
    const abort = new AbortController();
    const render = createRenderer({ resolve: async () => ["93.184.216.34"] })({
      endpoint: browser.endpoint,
      headers: {},
      url: "https://example.com/",
      signal: abort.signal,
    });
    const outcome = expect(render).rejects.toThrow("too slow");

    await browser.navigating;
    abort.abort(new Error("too slow"));
    await outcome;
    await browser.gone;

    expect(browser.seen.slice(-2)).toEqual(["Browser.close", "disconnect"]);
    await browser.stop();
  });
});
