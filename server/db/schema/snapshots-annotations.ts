import {
  pgTable,
  text,
  timestamp,
  integer,
  jsonb,
  uniqueIndex,
  date,
  real,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { idColumns, timestamps } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { pages } from "./onpage-cwv-sitemaps";

export const projectSnapshots = pgTable(
  "project_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    metrics: jsonb("metrics").notNull(),
    vs30dAgo: jsonb("vs_30d_ago"),
  },
  (table) => ({
    projectDateCalcIdx: index("project_snapshots_project_date_calc_idx").on(
      table.projectId,
      table.validForDate.desc(),
      table.calculatedAt.desc(),
    ),
  }),
);

// query_snapshots: top queries with 30-day trends and volatility
export const querySnapshots = pgTable(
  "query_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position"),
  },
  (table) => ({
    projectDateIdx: index("query_snapshots_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    queryDateIdx: index("query_snapshots_query_date_idx").on(
      table.query,
      table.validForDate.desc(),
    ),
  }),
);

// page_snapshots: page-level trends and stability metrics
export const pageSnapshots = pgTable(
  "page_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "cascade",
    }),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    statusCode: integer("status_code"),
    renderingMode: text("rendering_mode"),
    avgCwvScore: integer("avg_cwv_score"),
  },
  (table) => ({
    projectDateIdx: index("page_snapshots_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    pageDateIdx: index("page_snapshots_page_date_idx").on(
      table.pageId,
      table.validForDate.desc(),
    ),
  }),
);

// query_volatilities: query ranking stability and variance metrics
export const queryVolatilities = pgTable(
  "query_volatilities",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    windowDays: integer("window_days").notNull().default(30),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    positionDelta: real("position_delta"),
    clicksDelta: real("clicks_delta"),
    impressionsDelta: real("impressions_delta"),
    volatilityScore: real("volatility_score"),
  },
  (table) => ({
    projectDateIdx: index("query_volatilities_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    queryDateIdx: index("query_volatilities_query_date_idx").on(
      table.query,
      table.validForDate.desc(),
    ),
  }),
);

export const performanceAnnotations = pgTable(
  "performance_annotations",
  {
    ...idColumns("performance_annotations"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    note: text("note").notNull(),
    kind: text("kind").notNull().default("note"),
    status: text("status"),
    priority: text("priority"),
    evidence: jsonb("evidence"),
    createdByClientId: text("created_by_client_id"),
    idempotencyKey: text("idempotency_key"),
    ...timestamps,
  },
  (table) => ({
    projectDateIdx: index("performance_annotations_project_date_idx").on(
      table.projectId,
      table.date,
    ),
    userProjectIdx: index("performance_annotations_user_project_idx").on(
      table.userId,
      table.projectId,
    ),
    userProjectIdempotencyIdx: uniqueIndex(
      "performance_annotations_user_project_idempotency_idx",
    ).on(table.userId, table.projectId, table.idempotencyKey),
  }),
);

export const performanceAnnotationKeywords = pgTable(
  "performance_annotation_keywords",
  {
    annotationId: integer("annotation_id")
      .notNull()
      .references(() => performanceAnnotations.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.annotationId, table.keyword] }),
    keywordIdx: index("performance_annotation_keywords_keyword_idx").on(
      table.keyword,
    ),
  }),
);

export const performanceAnnotationPages = pgTable(
  "performance_annotation_pages",
  {
    annotationId: integer("annotation_id")
      .notNull()
      .references(() => performanceAnnotations.id, { onDelete: "cascade" }),
    page: text("page").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.annotationId, table.page] }),
    pageIdx: index("performance_annotation_pages_page_idx").on(table.page),
  }),
);
