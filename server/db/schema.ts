// Dialect-aware schema barrel.
//
// At runtime we re-export the schema for the active dialect so that
// `import { user } from "~~/server/db/schema"` works in code that doesn't
// need to know which DB is wired up. drizzle-kit imports the dialect-specific
// files directly (configured in drizzle.config.ts).
//
// When schema changes, update BOTH ./schema.sqlite.ts AND ./schema.postgres.ts
// to keep them in sync. There's no shared base for the columns themselves
// because sqlite-core and pg-core use different table builders.

const dialect = (process.env.DB_DIALECT ?? "sqlite") as "sqlite" | "postgres";

export const schema =
  dialect === "postgres"
    ? await import("./schema.postgres")
    : await import("./schema.sqlite");

const activeSchema = schema as typeof import("./schema.postgres");

export const {
  user,
  userProperties,
  session,
  account,
  verification,
  workerTaskEvents,
  performanceAnnotations,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  unassignedKeywordDaily,
  unassignedKeywordPageDaily,
  projects,
  projectGscProperties,
  pages,
} = activeSchema;
