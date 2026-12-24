import { describe, expect, it } from "vitest";

import { gscOauthNotice, withoutGscOauthNotice } from "./gsc-oauth-notice";

const projects = [
  { id: "synced1", synced: true },
  { id: "waiting1", synced: false },
  { id: "waiting2", synced: false },
];

describe("the notice after Google sent the user back", () => {
  it("is not shown without a gsc value", () => {
    expect(gscOauthNotice({}, projects)).toBeNull();
  });

  it("ignores values Google does not send", () => {
    expect(gscOauthNotice({ gsc: "<b>hi</b>" }, projects)).toBeNull();
    expect(gscOauthNotice({ gsc: "missing-refresh-token" }, projects)).toBe(
      null,
    );
    expect(gscOauthNotice({ gsc: ["access_denied"] }, projects)).toBeNull();
  });

  it("retries for the project the callback named, keeping its flow", () => {
    expect(
      gscOauthNotice(
        { gsc: "access_denied", project: "waiting2", onboarding: "1" },
        projects,
      ),
    ).toEqual({
      reconnect: {
        projectId: "waiting2",
        href: "/api/gsc/oauth-start?projectCuid=waiting2&onboarding=1",
      },
    });
    expect(
      gscOauthNotice(
        {
          gsc: "access_denied",
          project: "synced1",
          returnTo: "settings-syncs",
        },
        projects,
      ),
    ).toEqual({
      reconnect: {
        projectId: "synced1",
        href: "/api/gsc/oauth-start?projectCuid=synced1&returnTo=settings-syncs",
      },
    });
  });

  it("does not trust a project that is not the user's", () => {
    expect(
      gscOauthNotice(
        { gsc: "access_denied", project: "someone-else", onboarding: "1" },
        projects,
      ),
    ).toEqual({
      reconnect: {
        projectId: "waiting1",
        href: "/api/gsc/oauth-start?projectCuid=waiting1",
      },
    });
  });

  it("drops a returnTo it does not know", () => {
    expect(
      gscOauthNotice(
        { gsc: "access_denied", project: "waiting1", returnTo: "//evil" },
        projects,
      ),
    ).toEqual({
      reconnect: {
        projectId: "waiting1",
        href: "/api/gsc/oauth-start?projectCuid=waiting1",
      },
    });
  });

  it("offers no retry when every property is connected", () => {
    expect(
      gscOauthNotice({ gsc: "access_denied" }, [{ id: "a", synced: true }]),
    ).toEqual({ reconnect: null });
  });

  it("takes only its own keys out of the URL", () => {
    expect(
      withoutGscOauthNotice({
        gsc: "access_denied",
        project: "p",
        onboarding: "1",
        returnTo: "settings-syncs",
        add: "1",
      }),
    ).toEqual({ add: "1" });
  });
});
