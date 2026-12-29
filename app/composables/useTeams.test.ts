/* What the switch off, an account change and a reload do to the chosen team. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

vi.mock("~/lib/auth-client", () => ({
  authClient: {
    getSession: async () => ({ data: { user: { id: session.user } } }),
  },
}));

const session = { user: "anna" };
/* What the renderer's in-process lookup answers while one is set (RANKH-152). */
let loadSession: (() => Promise<unknown>) | undefined;
/* The browser's cookie, which outlives a reload. */
let jar: Record<string, unknown> = {};

const TEAMS = [
  { cuid: "a", name: "A" },
  { cuid: "b", name: "B" },
];

afterEach(() => {
  vi.unstubAllGlobals();
  jar = {};
  session.user = "anna";
  loadSession = undefined;
});

/** One page load. */
async function load(teams: () => unknown = () => ({ teams: TEAMS })) {
  const states = new Map<string, vue.Ref<unknown>>();
  const $fetch = vi.fn(async () => teams());
  vi.stubGlobal("$fetch", $fetch);
  vi.stubGlobal("useState", (key: string, init: () => unknown) => {
    if (!states.has(key)) states.set(key, vue.ref(init()));
    return states.get(key);
  });
  vi.stubGlobal("useCookie", (name: string) => ({
    get value() {
      return jar[name];
    },
    set value(next: unknown) {
      jar[name] = JSON.parse(JSON.stringify(next));
    },
  }));
  vi.stubGlobal("useRequestHeaders", () => ({}));
  vi.stubGlobal(
    "useRequestEvent",
    () => loadSession && { context: { loadSession } },
  );
  vi.stubGlobal("createError", (options: object) =>
    Object.assign(new Error("session check"), options),
  );
  vi.stubGlobal(
    "useAsyncData",
    (_key: string, handler: () => Promise<unknown>) => {
      const data = vue.ref<unknown>(undefined);
      const status = vue.ref("pending");
      const done = handler().then(
        (value) => {
          data.value = value;
          status.value = "success";
        },
        () => (status.value = "error"),
      );
      return Object.assign(done, { data, status, refresh: async () => {} });
    },
  );
  vi.stubGlobal("computed", vue.computed);
  const { useTeams } = await import("./useTeams");
  const list = useTeams();
  await list.ready;
  return list;
}

describe("useTeams", () => {
  it("remembers the choice over a reload", async () => {
    const first = await load();
    first.select("b");
    expect(first.selected.value?.cuid).toBe("b");

    expect((await load()).selected.value?.cuid).toBe("b");
  });

  it("does not hand it to another account on the same browser", async () => {
    (await load()).select("b");

    session.user = "ben";
    const ben = await load();
    expect(ben.selected.value).toBeNull();
    ben.select("a");

    session.user = "anna";
    expect((await load()).selected.value?.cuid).toBe("b");
  });

  it("falls back to all when the remembered team is gone", async () => {
    (await load()).select("b");

    const later = await load(() => ({ teams: [TEAMS[0]] }));
    expect(later.selected.value).toBeNull();
  });

  it("is off, without teams, while the switch is off", async () => {
    const list = await load(() => {
      throw Object.assign(new Error("Not found"), { statusCode: 404 });
    });
    expect(list.enabled.value).toBe(false);
    expect(list.teams.value).toEqual([]);
    expect(list.selected.value).toBeNull();
  });

  it("does not take a failed request for the switch being off", async () => {
    const list = await load(() => {
      throw Object.assign(new Error("down"), { statusCode: 500 });
    });
    expect(list.status.value).toBe("error");
    expect(list.teams.value).toEqual([]);
  });

  describe("who is asking (RANKH-152)", () => {
    it("reads the person from the renderer's own lookup when there is one", async () => {
      session.user = "not-asked";
      loadSession = async () => ({ user: { id: "anna" } });
      (await load()).select("b");

      loadSession = async () => ({ user: { id: "anna" } });
      expect((await load()).selected.value?.cuid).toBe("b");
    });

    it("does not make a list of one when the lookup fails", async () => {
      loadSession = async () => {
        throw new Error("database is down");
      };

      const list = await load();

      expect(list.status.value).toBe("error");
      expect(list.teams.value).toEqual([]);
    });
  });

  describe("team cookie secure attribute", () => {
    it("sets secure: true over HTTPS and secure: false for local HTTP development", async () => {
      const seenOptions: Array<Record<string, unknown> | undefined> = [];
      const { shouldUseSecureCookie, useTeamChoice } =
        await import("./useTeams");

      expect(shouldUseSecureCookie({ protocol: "https:" })).toBe(true);
      expect(
        shouldUseSecureCookie({
          protocol: "http:",
          forwardedProto: "https",
        }),
      ).toBe(true);
      expect(
        shouldUseSecureCookie({
          protocol: "http:",
          betterAuthUrl: "https://aio.rankheld.de",
        }),
      ).toBe(true);
      expect(
        shouldUseSecureCookie({
          protocol: "http:",
          betterAuthUrl: "http://localhost:9999",
        }),
      ).toBe(false);
      expect(shouldUseSecureCookie({ protocol: "http:" })).toBe(false);

      vi.stubGlobal("useState", (_key: string, init: () => unknown) =>
        vue.ref(init()),
      );
      vi.stubGlobal(
        "useCookie",
        (_name: string, options?: Record<string, unknown>) => {
          seenOptions.push(options);
          return vue.ref(null);
        },
      );
      vi.stubGlobal("useRequestHeaders", () => ({
        "x-forwarded-proto": "https",
      }));

      useTeamChoice();
      expect(seenOptions[0]).toMatchObject({
        sameSite: "lax",
        path: "/",
        secure: true,
      });
    });
  });
});
