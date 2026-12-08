// A wallet's current token accounts, for the cleanup planner (M4-02, ADR 0008): `getTokenAccountsByOwner`
// (jsonParsed, confirmed), once per token program, through the Helius adapter (shared bucket, timeout, backoff).
// The jsonParsed body is validated with zod and mapped to the planner's `TokenAccountState`. 1 credit per call.
// Token metadata is never read: accounts are identified by address and mint only.
import { z } from "zod";
import { PROGRAM_ADDRESS_OF, type TokenAccountState, type TokenProgramKind } from "@/core/cleanup";
import { HeliusError } from "./client";

export const TOKEN_PROGRAMS: readonly TokenProgramKind[] = ["token", "token-2022"];

/** The JSON-RPC call for one program (what the route sends and what the fixture recorder recorded). */
export function tokenAccountsRequest(owner: string, program: TokenProgramKind): { method: "getTokenAccountsByOwner"; params: unknown[] } {
  return {
    method: "getTokenAccountsByOwner",
    params: [owner, { programId: PROGRAM_ADDRESS_OF[program] }, { encoding: "jsonParsed", commitment: "confirmed" }],
  };
}

const u64String = z.string().regex(/^\d{1,20}$/);
// JSON numbers from the node; only compared with zero or carried as integers, never used as floats.
const u64Number = z.number().int().nonnegative();
const base58 = z.string().min(32).max(44);

const extensionSchema = z.object({ extension: z.string().max(64), state: z.unknown().optional() });

const parsedAccountSchema = z.object({
  pubkey: base58,
  account: z.object({
    lamports: u64Number,
    owner: base58,
    data: z.object({
      program: z.enum(["spl-token", "spl-token-2022"]),
      parsed: z.object({
        type: z.literal("account"),
        info: z.object({
          mint: base58,
          owner: base58,
          state: z.enum(["initialized", "frozen"]),
          isNative: z.boolean().optional(),
          tokenAmount: z.object({ amount: u64String }),
          closeAuthority: base58.optional(),
          extensions: z.array(extensionSchema).max(64).optional(),
        }),
      }),
    }),
  }),
});

export const tokenAccountsResultSchema = z.object({
  context: z.object({ slot: u64Number }),
  value: z.array(parsedAccountSchema).max(10_000),
});

function withheldOf(extensions: z.infer<typeof extensionSchema>[]): string {
  const fee = extensions.find((e) => e.extension === "transferFeeAmount");
  const parsed = z.object({ withheldAmount: u64Number }).safeParse(fee?.state);
  return parsed.success ? BigInt(parsed.data.withheldAmount).toString() : "0";
}

function toState(item: z.infer<typeof parsedAccountSchema>, program: TokenProgramKind): TokenAccountState {
  const { info } = item.account.data.parsed;
  const extensions = info.extensions ?? [];
  return {
    address: item.pubkey,
    program,
    mint: info.mint,
    amount: info.tokenAmount.amount,
    owner: info.owner,
    closeAuthority: info.closeAuthority ?? null,
    state: info.state,
    extensions: extensions.map((e) => e.extension),
    withheldAmount: withheldOf(extensions),
    lamports: BigInt(item.account.lamports).toString(),
  };
}

/** Validates one `getTokenAccountsByOwner` result and maps it; an account under another program is refused. */
export function parseTokenAccounts(result: unknown, program: TokenProgramKind): { slot: number; accounts: TokenAccountState[] } {
  const parsed = tokenAccountsResultSchema.safeParse(result);
  if (!parsed.success) throw new HeliusError("invalid_response", "Helius tokenAccounts result failed validation");
  const expected = PROGRAM_ADDRESS_OF[program];
  if (parsed.data.value.some((item) => item.account.owner !== expected)) {
    throw new HeliusError("invalid_response", "Helius tokenAccounts result holds an account of another program");
  }
  return { slot: parsed.data.context.slot, accounts: parsed.data.value.map((item) => toState(item, program)) };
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
