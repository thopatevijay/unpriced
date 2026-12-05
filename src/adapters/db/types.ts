import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "@/db/schema";

/**
 * Any Drizzle Postgres database over this schema: the app's neon-http client (`getDb()`) or a
 * node-postgres client in integration tests. Repository helpers take it as their first argument.
 */
export type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;
