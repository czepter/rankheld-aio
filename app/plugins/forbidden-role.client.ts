import { PROJECTS_DATA_KEY } from "~/composables/useProjectData";
import { forbiddenMessage, watchRoleRefusals } from "~/utils/forbidden-role";

/**
 * One answer to the server refusing for a role, wherever the request came from:
 * say so in words, and re-read the roles so the controls lock (the role was
 * changed while the page was open).
 *
 * This wraps the browser's `fetch`, not `$fetch`: the client behind `$fetch` is
 * a constant made before any plugin runs, and it calls `fetch` anew each time.
 */
export default defineNuxtPlugin((nuxtApp) => {
  globalThis.fetch = watchRoleRefusals(
    globalThis.fetch.bind(globalThis),
    (capability) => {
      const { t } = nuxtApp.$i18n as { t: (key: string) => string };
      void nuxtApp.runWithContext(() => {
        const { $toast } = useNuxtApp();
        $toast.error(forbiddenMessage(t, capability), { id: "forbidden-role" });
        void refreshNuxtData(PROJECTS_DATA_KEY);
      });
    },
  );
});
