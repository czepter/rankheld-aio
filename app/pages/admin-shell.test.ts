import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("admin operations shell", () => {
  it("uses a dedicated admin shell instead of the public header", () => {
    const layout = read("app/layouts/admin.vue");

    expect(layout).toContain("<AdminTopbar");
    expect(layout).toContain("<AdminSidebar");
    expect(layout).not.toContain("<LayoutHeader");
  });

  it("provides an admin topbar with mobile navigation and utility controls", () => {
    expect(existsSync("app/components/admin/AdminTopbar.vue")).toBe(true);

    const topbar = read("app/components/admin/AdminTopbar.vue");

    expect(topbar).toContain("admin.shell.controlPlane");
    expect(topbar).toContain("admin.shell.mobileMenu");
    expect(topbar).toContain("<SheetTrigger");
    expect(topbar).toContain("<AdminSidebar");
    expect(topbar).toContain(':mobile="true"');
    expect(topbar).toContain('aria-label="Color Mode Menu"');
    expect(topbar).toContain('aria-label="Language Menu"');
    expect(topbar).toContain('aria-label="User Menu"');
  });

  it("keeps all admin routes in the operations sidebar", () => {
    const sidebar = read("app/components/admin/AdminSidebar.vue");

    expect(sidebar).toContain('localePath("/admin")');
    expect(sidebar).toContain('localePath("/admin/users")');
    expect(sidebar).toContain('localePath("/admin/workers")');
    expect(sidebar).toContain('localePath("/admin/costs")');
    expect(sidebar).toContain('localePath("/admin/settings")');
    // The active item is a filled surface, not an accent bar on the left.
    expect(sidebar).toContain("bg-sidebar-accent");
    expect(sidebar).toContain("rounded-sm");
    expect(sidebar).not.toContain("border-l-2");
    expect(sidebar).toContain("SheetClose");
  });

  it("adds localized shell labels", () => {
    const de = read("i18n/locales/de.ts");
    const en = read("i18n/locales/en.ts");

    expect(de).toContain("controlPlane:");
    expect(de).toContain("Zur App");
    expect(en).toContain("controlPlane:");
    expect(en).toContain("Back to app");
  });
});
