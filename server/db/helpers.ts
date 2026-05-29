import { bigserial, text, timestamp } from "drizzle-orm/pg-core";
import { createId } from "@paralleldrive/cuid2";

// Per-table id+cuid factory. The unique constraint name is bound to the
// table name so that spreading the result into multiple pgTable() calls
// produces distinct constraints (Postgres constraint names are schema-wide).
export const idColumns = (tableName: string) => ({
  id: bigserial("id", { mode: "number" }).primaryKey(),
  cuid: text("cuid")
    .notNull()
    .unique(`${tableName}_cuid_unique`)
    .$defaultFn(() => createId()),
});

export const timestamps = {
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
};
