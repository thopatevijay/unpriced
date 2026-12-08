// A wallet's current token accounts, for the cleanup planner (M4-02, ADR 0008): `getTokenAccountsByOwner`
// (jsonParsed, confirmed), once per token program, through the Helius adapter (shared bucket, timeout, backoff).
// The jsonParsed body is validated with zod and mapped to the planner's `TokenAccountState`. 1 credit per call.
// Token metadata is never read: accounts are identified by address and mint only.
import { z } from "zod";
import { PROGRAM_ADDRESS_OF, type TokenAccountState, type TokenProgramKind } from "@/core/cleanup";
import { ownedBy, parsedTokenAccountSchema, toTokenAccountState } from "@/adapters/solana/token-account-state";
import { HeliusError } from "./client";

export const TOKEN_PROGRAMS: readonly TokenProgramKind[] = ["token", "token-2022"];

/** The JSON-RPC call for one program (what the route sends and what the fixture recorder recorded). */
export function tokenAccountsRequest(owner: string, program: TokenProgramKind): { method: "getTokenAccountsByOwner"; params: unknown[] } {
  return {
    method: "getTokenAccountsByOwner",
    params: [owner, { programId: PROGRAM_ADDRESS_OF[program] }, { encoding: "jsonParsed", commitment: "confirmed" }],
  };
}

const u64Number = z.number().int().nonnegative();
const base58 = z.string().min(32).max(44);

const byOwnerItemSchema = z.object({ pubkey: base58, account: parsedTokenAccountSchema });

export const tokenAccountsResultSchema = z.object({
  context: z.object({ slot: u64Number }),
  value: z.array(byOwnerItemSchema).max(10_000),
});

/** Validates one `getTokenAccountsByOwner` result and maps it; an account under another program is refused. */
export function parseTokenAccounts(result: unknown, program: TokenProgramKind): { slot: number; accounts: TokenAccountState[] } {
  const parsed = tokenAccountsResultSchema.safeParse(result);
  if (!parsed.success) throw new HeliusError("invalid_response", "Helius tokenAccounts result failed validation");
  if (parsed.data.value.some((item) => !ownedBy(item.account, program))) {
    throw new HeliusError("invalid_response", "Helius tokenAccounts result holds an account of another program");
  }
  return { slot: parsed.data.context.slot, accounts: parsed.data.value.map((item) => toTokenAccountState(item.pubkey, item.account, program)) };
}

export interface TokenAccountCaller {
  tokenAccountsByOwner(owner: string, program: TokenProgramKind): Promise<{ result: unknown; attempts: number }>;
}

/** Both programs' accounts for `owner`, read one after the other through the shared transport. */
export async function readTokenAccounts(caller: TokenAccountCaller, owner: string): Promise<TokenAccountState[]> {
  const out: TokenAccountState[] = [];
  for (const program of TOKEN_PROGRAMS) {
    const { result } = await caller.tokenAccountsByOwner(owner, program);
    out.push(...parseTokenAccounts(result, program).accounts);
  }
  return out;
}
