import { afterEach, describe, expect, it, vi } from "vitest";

import { copyTextToClipboard } from "./copy-to-clipboard";

afterEach(() => vi.unstubAllGlobals());

describe("copyTextToClipboard", () => {
  it("hands the clipboard a promise, so the click does not expire", async () => {
    const items: { "text/plain": Promise<Blob> }[] = [];
    class Item {
      constructor(public data: { "text/plain": Promise<Blob> }) {
        items.push(data);
      }
    }
    const write = vi.fn(async (list: Item[]) => {
      expect(list).toHaveLength(1);
      expect(await list[0]!.data["text/plain"].then((b) => b.text())).toBe(
        "Text",
      );
    });
    vi.stubGlobal("ClipboardItem", Item);
    vi.stubGlobal("navigator", { clipboard: { write, writeText: vi.fn() } });
    await copyTextToClipboard(Promise.resolve("Text"));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("calls write before the text is made", async () => {
    class Item {
      constructor(public data: { "text/plain": Promise<Blob> }) {}
    }
    const write = vi.fn(async (list: Item[]) => {
      await list[0]!.data["text/plain"];
    });
    vi.stubGlobal("ClipboardItem", Item);
    vi.stubGlobal("navigator", { clipboard: { write, writeText: vi.fn() } });
    let resolve!: (text: string) => void;
    const pending = new Promise<string>((r) => (resolve = r));
    const done = copyTextToClipboard(pending);
    expect(write).toHaveBeenCalledTimes(1);
    resolve("Text");
    await done;
  });

  it("falls back to writeText after the text is made", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("ClipboardItem", undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await copyTextToClipboard(Promise.resolve("Text"));
    expect(writeText).toHaveBeenCalledWith("Text");
  });

  it("rejects when the text cannot be made", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn() } });
    await expect(
      copyTextToClipboard(Promise.reject(new Error("offline"))),
    ).rejects.toThrow("offline");
  });
});
