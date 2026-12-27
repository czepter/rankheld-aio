import core from "./de/core";
import authAccount from "./de/auth-account";
import admin from "./de/admin";
import projectsTeamsSharing from "./de/projects-teams-sharing";
import gscSearch from "./de/gsc-search";
import bingAnalyticsIndexnow from "./de/bing-analytics-indexnow";
import onpageAuditCwv from "./de/onpage-audit-cwv";
import serp from "./de/serp";
import researchAiDomains from "./de/research-ai-domains";
import recommendationsNotes from "./de/recommendations-notes";

export default {
  ...core,
  ...authAccount,
  ...admin,
  ...projectsTeamsSharing,
  ...gscSearch,
  ...bingAnalyticsIndexnow,
  ...onpageAuditCwv,
  ...serp,
  ...researchAiDomains,
  ...recommendationsNotes,
};
