/*
 * What can be done with a project's sitemaps: add one, read one again, ignore
 * it, take it out. Each answers with a toast and reloads the lists that show
 * sitemaps.
 */
type RequestFailure = {
  statusCode?: number;
  data?: { data?: { reason?: string } };
};

export function useSitemapActions(projectId: string) {
  const { t } = useI18n();
  const { $toast } = useNuxtApp();
  const base = `/api/projects/${encodeURIComponent(projectId)}/sitemaps`;
  const busy = ref(false);

  const reload = () =>
    refreshNuxtData([
      `project-data:${projectId}:sitemaps`,
      `detail-sitemaps:${projectId}`,
    ]);

  async function run<T>(
    request: () => Promise<T>,
    failure: (error: RequestFailure) => string,
    success?: string,
  ): Promise<T | null> {
    busy.value = true;
    try {
      const result = await request();
      if (success) $toast.success(success);
      await reload();
      return result;
    } catch (error) {
      $toast.error(failure(error as RequestFailure));
      return null;
    } finally {
      busy.value = false;
    }
  }

  const generic = () => t("detail.sitemap.actions.failed");

  return {
    busy,
    /** Resolves to the failure text, or null once the sitemap is added. */
    async add(url: string): Promise<string | null> {
      busy.value = true;
      try {
        await $fetch(base, { method: "POST", body: { url } });
        await reload();
        return null;
      } catch (error) {
        const failure = error as RequestFailure;
        if (failure.statusCode !== 400)
          return t("detail.sitemap.addDialog.failed");
        return failure.data?.data?.reason === "other-domain"
          ? t("detail.sitemap.addDialog.otherDomain")
          : t("detail.sitemap.addDialog.invalid");
      } finally {
        busy.value = false;
      }
    },
    refresh: (cuid: string) =>
      run(
        () =>
          $fetch(`${base}/${encodeURIComponent(cuid)}/refresh`, {
            method: "POST",
          }),
        (error) =>
          error.statusCode === 409
            ? t("detail.sitemap.actions.refreshNoProperty")
            : generic(),
        t("detail.sitemap.actions.refreshQueued"),
      ),
    ignore: (cuid: string) =>
      run(
        () =>
          $fetch(`${base}/${encodeURIComponent(cuid)}`, {
            method: "PATCH",
            body: { state: "ignored" },
          }),
        generic,
        t("detail.sitemap.actions.ignored"),
      ),
    unignore: (cuid: string) =>
      run(
        () =>
          $fetch(`${base}/${encodeURIComponent(cuid)}`, {
            method: "PATCH",
            body: { state: "active" },
          }),
        generic,
        t("detail.sitemap.actions.unignored"),
      ),
    /** Asks first; resolves to whether the sitemap is gone. */
    async remove(cuid: string): Promise<boolean> {
      if (!confirm(t("detail.sitemap.actions.removeConfirm"))) return false;
      const result = await run(
        () =>
          $fetch(`${base}/${encodeURIComponent(cuid)}`, {
            method: "PATCH",
            body: { state: "removed" },
          }),
        generic,
        t("detail.sitemap.actions.removed"),
      );
      return result !== null;
    },
  };
}
