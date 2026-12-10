import { expect, it } from "vitest";

import {
  addOwnProfiles,
  getOwnProfileUrls,
  removeOwnProfiles,
} from "#server/services/projects/own-profiles";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { MAX_OWN_PROFILES } from "~~/shared/utils/own-profiles";

async function makeOwnedProject(id: string) {
  const owner = await makeUser({ id });
  const project = await makeProject({
    userId: owner.id,
    cuid: `${id}-project`,
    rootUrl: "https://www.acme.de",
  });
  return { owner, cuid: project.cuid };
}

describeIntegration("addOwnProfiles / removeOwnProfiles", () => {
  it("appends normalised profiles and reports skipped inputs", async () => {
    await withCleanDb(async () => {
      const { owner, cuid } = await makeOwnedProject("profiles-add");
      await addOwnProfiles(owner.id, cuid, ["instagram.com/acme"]);

      expect(
        await addOwnProfiles(owner.id, cuid, [
          "https://www.Instagram.com/ACME/",
          "m.facebook.com/acme",
          "facebook.com/acme/",
          "instagram.com",
          "https://shop.acme.de/team",
        ]),
      ).toEqual({
        status: "ok",
        urls: ["instagram.com/acme", "facebook.com/acme"],
        added: ["facebook.com/acme"],
        alreadySaved: ["instagram.com/ACME"],
        rejected: ["instagram.com", "https://shop.acme.de/team"],
      });
    });
  });

  it("keeps both of two parallel additions", async () => {
    await withCleanDb(async () => {
      const { owner, cuid } = await makeOwnedProject("profiles-parallel");

      await Promise.all([
        addOwnProfiles(owner.id, cuid, ["instagram.com/a"]),
        addOwnProfiles(owner.id, cuid, ["instagram.com/b"]),
      ]);

      const { urls } = await getOwnProfileUrls(owner.id, cuid);
      expect([...urls].sort()).toEqual(["instagram.com/a", "instagram.com/b"]);
    });
  });

  it("saves nothing when the list would exceed the limit", async () => {
    await withCleanDb(async () => {
      const { owner, cuid } = await makeOwnedProject("profiles-limit");
      const full = Array.from(
        { length: MAX_OWN_PROFILES },
        (_, i) => `instagram.com/p${i}`,
      );
      await addOwnProfiles(owner.id, cuid, full);

      expect(
        await addOwnProfiles(owner.id, cuid, ["instagram.com/extra"]),
      ).toEqual({
        status: "limit_exceeded",
        limit: MAX_OWN_PROFILES,
        urls: full,
      });
    });
  });

  it("removes only the given profiles, in any spelling", async () => {
    await withCleanDb(async () => {
      const { owner, cuid } = await makeOwnedProject("profiles-remove");
      await addOwnProfiles(owner.id, cuid, [
        "instagram.com/acme",
        "facebook.com/acme",
      ]);

      expect(
        await removeOwnProfiles(owner.id, cuid, [
          "https://www.instagram.com/Acme/?hl=de",
          "tiktok.com/@nobody",
          "nonsense",
        ]),
      ).toEqual({
        urls: ["facebook.com/acme"],
        removed: ["instagram.com/acme"],
        notFound: ["tiktok.com/@nobody", "nonsense"],
      });
    });
  });

  it("refuses another user's project", async () => {
    await withCleanDb(async () => {
      const { cuid } = await makeOwnedProject("profiles-owner");
      const other = await makeUser({ id: "profiles-intruder" });

      await expect(
        addOwnProfiles(other.id, cuid, ["instagram.com/x"]),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        removeOwnProfiles(other.id, cuid, ["instagram.com/x"]),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
