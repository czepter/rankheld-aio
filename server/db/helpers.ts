import { bigserial, text, timestamp } from "drizzle-orm/pg-core";
import { createId } from "@paralleldrive/cuid2";

export const idColumns = {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  cuid: text("cuid")
    .notNull()
    .unique()
    .$defaultFn(() => createId()),
};

export const timestamps = {
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
};
