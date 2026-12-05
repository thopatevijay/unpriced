import { defineConfig } from "drizzle-kit";

// `pnpm db:generate` needs no database. `pnpm db:migrate` connects over TCP (the `pg` driver) with
// DATABASE_URL_UNPOOLED: Docker Postgres or the Neon `dev` branch locally, and the Neon `production`
// branch only inside the Vercel production build (scripts/vercel-build.sh).
const url = process.env.DATABASE_URL_UNPOOLED ?? "";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url },
  strict: true,
  verbose: false,
});
