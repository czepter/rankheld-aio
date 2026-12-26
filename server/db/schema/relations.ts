import { relations } from "drizzle-orm";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { pages, pageStateEvents, cwvRuns } from "./onpage-cwv-sitemaps";
import {
  gscConnections,
  projectGscProperties,
  syncJobs,
  syncEvents,
  keywordQueries,
} from "./gsc";
import {
  gaConnections,
  analyticsTokenConnections,
  projectAnalyticsSources,
} from "./analytics";
import { serpKeywords, trackedKeywords, serpRankings } from "./serp";

// Relations
export const projectsRelations = relations(projects, ({ many, one }) => ({
  gscProperties: many(projectGscProperties),
  syncJobs: many(syncJobs),
  syncEvents: many(syncEvents),
  pages: many(pages),
  cwvRuns: many(cwvRuns),
  user: one(user, { fields: [projects.userId], references: [user.id] }),
}));

export const projectGscPropertiesRelations = relations(
  projectGscProperties,
  ({ one, many }) => ({
    project: one(projects, {
      fields: [projectGscProperties.projectId],
      references: [projects.id],
    }),
    gscConnection: one(gscConnections, {
      fields: [projectGscProperties.gscConnectionId],
      references: [gscConnections.id],
    }),
    syncJobs: many(syncJobs),
    syncEvents: many(syncEvents),
  }),
);

export const projectAnalyticsSourcesRelations = relations(
  projectAnalyticsSources,
  ({ one }) => ({
    project: one(projects, {
      fields: [projectAnalyticsSources.projectId],
      references: [projects.id],
    }),
    gaConnection: one(gaConnections, {
      fields: [projectAnalyticsSources.gaConnectionId],
      references: [gaConnections.id],
    }),
    tokenConnection: one(analyticsTokenConnections, {
      fields: [projectAnalyticsSources.tokenConnectionId],
      references: [analyticsTokenConnections.id],
    }),
  }),
);

// Relations for pages
export const pagesRelations = relations(pages, ({ one, many }) => ({
  project: one(projects, {
    fields: [pages.projectId],
    references: [projects.id],
  }),
  targetKeywordQueries: many(keywordQueries),
  stateEvents: many(pageStateEvents),
  cwvRuns: many(cwvRuns),
}));

export const keywordQueriesRelations = relations(keywordQueries, ({ one }) => ({
  project: one(projects, {
    fields: [keywordQueries.projectId],
    references: [projects.id],
  }),
  targetPage: one(pages, {
    fields: [keywordQueries.targetPageId],
    references: [pages.id],
  }),
}));

export const pageStateEventsRelations = relations(
  pageStateEvents,
  ({ one }) => ({
    page: one(pages, {
      fields: [pageStateEvents.pageId],
      references: [pages.id],
    }),
    project: one(projects, {
      fields: [pageStateEvents.projectId],
      references: [projects.id],
    }),
  }),
);

// Relations for cwv_runs
export const cwvRunsRelations = relations(cwvRuns, ({ one }) => ({
  page: one(pages, {
    fields: [cwvRuns.pageId],
    references: [pages.id],
  }),
  project: one(projects, {
    fields: [cwvRuns.projectId],
    references: [projects.id],
  }),
}));

export const serpKeywordsRelations = relations(serpKeywords, ({ many }) => ({
  trackedKeywords: many(trackedKeywords),
  rankings: many(serpRankings),
}));

export const trackedKeywordsRelations = relations(
  trackedKeywords,
  ({ one }) => ({
    project: one(projects, {
      fields: [trackedKeywords.projectId],
      references: [projects.id],
    }),
    serpKeyword: one(serpKeywords, {
      fields: [trackedKeywords.serpKeywordId],
      references: [serpKeywords.id],
    }),
    targetPage: one(pages, {
      fields: [trackedKeywords.targetPageId],
      references: [pages.id],
    }),
  }),
);

export const serpRankingsRelations = relations(serpRankings, ({ one }) => ({
  serpKeyword: one(serpKeywords, {
    fields: [serpRankings.serpKeywordId],
    references: [serpKeywords.id],
  }),
}));
