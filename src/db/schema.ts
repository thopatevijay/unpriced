import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Bootstrap table (M0-07): gives the migrations pipeline something to migrate and the hello workflow
// somewhere to write. M1-01 replaces this file with the product tables.
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type AppMetaRow = typeof appMeta.$inferSelect;
