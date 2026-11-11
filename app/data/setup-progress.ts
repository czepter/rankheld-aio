import type { SetupProgress } from "~~/shared/utils/project-setup-checklist";

/**
 * Fixed checklist state for the visual prototype (`?visual-prototype=1`),
 * where no API answers. Mixes every state so the card can be reviewed.
 */
export const prototypeSetupProgress: SetupProgress = {
  steps: [
    { key: "gscConnected", state: "done", required: true, detail: null },
    { key: "gscFirstData", state: "running", required: true, detail: null },
    { key: "serpKeyword", state: "todo", required: false, detail: null },
    {
      key: "pagesDiscovered",
      state: "done",
      required: false,
      detail: "noSitemap",
    },
    { key: "firstAnnotation", state: "todo", required: false, detail: null },
  ],
  doneCount: 2,
  totalCount: 5,
  visible: true,
  dismissalStale: false,
};
