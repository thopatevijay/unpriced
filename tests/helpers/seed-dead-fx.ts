// M3-09 e2e set-up: the recorded INR hours of the dead-token fixtures into the database named by DATABASE_URL (real FX
// loader, CoinGecko replayed; no key, no network). Prints one JSON line: the loader's result.
//   DATABASE_URL=postgres://…/unpriced_e2e_m309 pnpm exec tsx tests/helpers/seed-dead-fx.ts
import { getDb } from "@/db/client";
import { seedDeadFx } from "./dead-fx";

console.log(JSON.stringify(await seedDeadFx(getDb())));
process.exit(0);
