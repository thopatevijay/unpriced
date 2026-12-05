import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import * as schema from "./schema";

// Database adapter (ADR 0003): Drizzle over Neon's HTTP driver, one round trip per query, no pool to
// manage inside a serverless function. Migrations do not use this client (drizzle-kit, TCP, unpooled).
export type Db = NeonHttpDatabase<typeof schema>;

let cached: Db | undefined;

export function getDb(): Db {
  if (cached) return cached;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  cached = drizzle({ client: neon(url), schema });
  return cached;
}
