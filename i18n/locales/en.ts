import core from "./en/core";
import authAccount from "./en/auth-account";
import admin from "./en/admin";
import projectsTeamsSharing from "./en/projects-teams-sharing";
import gscSearch from "./en/gsc-search";
import bingAnalyticsIndexnow from "./en/bing-analytics-indexnow";
import onpageAuditCwv from "./en/onpage-audit-cwv";
import serp from "./en/serp";
import researchAiDomains from "./en/research-ai-domains";
import recommendationsNotes from "./en/recommendations-notes";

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
