// Loads the M2-01 normaliser cases (tests/fixtures/helius/cases): one real recorded transaction each,
// with the wallet it is normalised for and, for the spam case, the recorded DAS token metadata.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gtfaFullItemSchema, type GtfaFullItem } from "@/adapters/helius/gtfa-schema";
import type { NormaliseContext, TokenMeta } from "@/core/ledger/normalise";

export const CASES_DIR = join(process.cwd(), "tests/fixtures/helius/cases");

interface RawCase {
  case: string;
  owner: string;
  signature: string;
  why: string;
  source: string | null;
  tx: unknown;
  context?: { getAsset: { response: { result: { id: string; content?: { metadata?: TokenMeta } } } }[] };
}

export interface LedgerCase {
  name: string;
  owner: string;
  signature: string;
  tx: GtfaFullItem;
  /** Token metadata recorded with the case (DAS getAsset), as the normaliser's spam context. */
  ctx: NormaliseContext | undefined;
}

export function loadCase(name: string): LedgerCase {
  const raw = JSON.parse(readFileSync(join(CASES_DIR, `${name}.json`), "utf8")) as RawCase;
  const assets = raw.context?.getAsset ?? [];
  const tokenMeta = new Map<string, TokenMeta>(
    assets.map((a) => [a.response.result.id, a.response.result.content?.metadata ?? {}]),
  );
  return {
    name: raw.case,
    owner: raw.owner,
    signature: raw.signature,
    tx: gtfaFullItemSchema.parse(raw.tx),
    ctx: assets.length > 0 ? { tokenMeta } : undefined,
  };
}

export function caseNames(): string[] {
  return readdirSync(CASES_DIR)
    .filter((f) => f.endsWith(".json") && f !== "manifest.json")
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
}
