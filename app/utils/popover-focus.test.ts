import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { focusPopoverPanel } from "./popover-focus";

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, path), "utf8");

const SELECTOR = '[data-slot="popover-content"]';

/* No DOM library: the elements offer what the handler uses. */
const element = (options: { isPanel?: boolean; panel?: unknown } = {}) => ({
  matches: vi.fn(
    (selector: string) => selector === SELECTOR && !!options.isPanel,
  ),
  querySelector: vi.fn((selector: string) =>
    selector === SELECTOR ? (options.panel ?? null) : null,
  ),
  focus: vi.fn(),
});

const openAutoFocus = (target: unknown) => {
  const event = { target, preventDefault: vi.fn() };
  focusPopoverPanel(event as unknown as Event);
  return event;
};

describe("focusing a popover's panel on open", () => {
  it("focuses the panel inside the wrapper instead of the wrapper", () => {
    const panel = element({ isPanel: true });
    const wrapper = element({ panel });

    const event = openAutoFocus(wrapper);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(panel.focus).toHaveBeenCalledExactlyOnceWith({
      preventScroll: true,
    });
    expect(wrapper.focus).not.toHaveBeenCalled();
  });

  it("focuses the target when it is the panel itself", () => {
    const panel = element({ isPanel: true });

    const event = openAutoFocus(panel);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(panel.focus).toHaveBeenCalledOnce();
  });

  it("leaves reka's own handling when there is no panel", () => {
    for (const target of [element(), null]) {
      expect(openAutoFocus(target).preventDefault).not.toHaveBeenCalled();
    }
  });
});

/* These two are about wiring and can only read the sources. */
describe("the notification bell's focus", () => {
  it("uses the handler for its popover", () => {
    expect(read("../components/app/AppNotifications.vue")).toMatch(
      /<PopoverContent\b[^>]*@open-auto-focus="focusPopoverPanel"/,
    );
  });

  it("looks for the slot the popover component sets", () => {
    const content = read("../components/ui/popover/PopoverContent.vue");
    expect(content).toContain('data-slot="popover-content"');
  });
});
