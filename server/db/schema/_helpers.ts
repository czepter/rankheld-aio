import { customType } from "drizzle-orm/pg-core";

export { idColumns, timestamps } from "../helpers";

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
